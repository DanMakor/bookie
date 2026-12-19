import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { createClient } from '@sanity/client';
import Stripe from 'stripe';

export const prerender = false;

interface PurchasedItem {
  id: string;
  qty: number;
}

interface ArtworkStockDocument {
  _id: string;
  _rev: string;
  stock: number;
}

interface FulfillmentRecord {
  _id: string;
  _type: 'stripeFulfillment';
  checkoutSessionId: string;
  paymentIntentId: string;
  eventId: string;
  createdAt: string;
}

class InsufficientStockError extends Error {}

function jsonResponse(message: string, status: number): Response {
  return new Response(message, { status });
}

export const POST: APIRoute = async ({ request }) => {
  const stripeKey = env.STRIPE_SECRET_KEY;
  const webhookSecret = env.STRIPE_WEBHOOK_SECRET;
  const projectId = env.PUBLIC_SANITY_PROJECT_ID;
  const dataset = env.PUBLIC_SANITY_DATASET || 'production';
  const sanityToken = env.SANITY_WRITE_TOKEN;

  if (!stripeKey || !webhookSecret || !projectId || !sanityToken) {
    console.error('Stripe webhook configuration is incomplete.');
    return jsonResponse('Webhook configuration error.', 500);
  }

  const signature = request.headers.get('stripe-signature');
  if (!signature) return jsonResponse('Missing Stripe signature.', 400);

  let event: Stripe.Event;
  const stripe = new Stripe(stripeKey, {
    httpClient: Stripe.createFetchHttpClient(),
  });

  try {
    // Keep the body raw: Stripe signature verification depends on the exact bytes.
    event = await stripe.webhooks.constructEventAsync(
      await request.text(),
      signature,
      webhookSecret,
    );
  } catch (error) {
    console.warn('Stripe webhook signature verification failed.');
    return jsonResponse('Invalid Stripe signature.', 400);
  }

  // Return success for unrelated events and for duplicates. Stripe may retry events.
  if (event.type !== 'checkout.session.completed') {
    return jsonResponse('Event ignored.', 200);
  }

  const session = event.data.object as Stripe.Checkout.Session;
  const paymentIntentId = typeof session.payment_intent === 'string'
    ? session.payment_intent
    : session.payment_intent?.id;
  if (!paymentIntentId) {
    console.warn('Completed Checkout Session had no PaymentIntent.', {
      sessionId: session.id,
    });
    return jsonResponse('Checkout Session is not capturable.', 200);
  }

  let paymentIntent: Stripe.PaymentIntent;
  try {
    paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);
  } catch (error) {
    console.error('Could not retrieve PaymentIntent for completed session.', {
      sessionId: session.id,
      paymentIntentId,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
    return jsonResponse('Could not verify payment authorization.', 500);
  }

  if (paymentIntent.status === 'succeeded') return jsonResponse('Already captured.', 200);
  if (paymentIntent.status !== 'requires_capture') {
    console.warn('PaymentIntent is not awaiting manual capture.', {
      sessionId: session.id,
      paymentIntentId,
      status: paymentIntent.status,
    });
    return jsonResponse('Payment is not awaiting capture.', 200);
  }

  let items: PurchasedItem[];
  try {
    const parsed: unknown = JSON.parse(session.metadata?.items || '');
    if (
      !Array.isArray(parsed) ||
      parsed.length === 0 ||
      !parsed.every(
        (item): item is PurchasedItem =>
          typeof item === 'object' &&
          item !== null &&
          typeof item.id === 'string' &&
          Number.isInteger(item.qty) &&
          item.qty > 0,
      )
    ) {
      throw new Error('Invalid item metadata');
    }
    const quantities = new Map<string, number>();
    for (const item of parsed) {
      quantities.set(item.id, (quantities.get(item.id) || 0) + item.qty);
    }
    items = [...quantities].map(([id, qty]) => ({ id, qty }));
  } catch {
    console.error('Checkout Session has invalid item metadata.', { sessionId: session.id });
    return jsonResponse('Invalid Checkout Session metadata.', 400);
  }

  const sanity = createClient({
    projectId,
    dataset,
    apiVersion: '2024-10-01',
    useCdn: false,
    token: sanityToken,
    perspective: 'published',
  });

  const fulfillmentId = `stripe-fulfillment-${session.id}`;
  const existingFulfillment = await sanity.fetch<FulfillmentRecord | null>(
    '*[_id == $id][0]{ _id, _type, checkoutSessionId, paymentIntentId, eventId, createdAt }',
    { id: fulfillmentId },
  );

  if (existingFulfillment) {
    if (existingFulfillment._type !== 'stripeFulfillment') {
      console.error('Fulfillment marker ID is occupied by another document type.', {
        sessionId: session.id,
      });
      return jsonResponse('Fulfillment record conflict.', 500);
    }
    return capturePayment(stripe, paymentIntentId, session.id);
  }

  let stockDocuments: Array<{ document: ArtworkStockDocument; qty: number }>;
  try {
    stockDocuments = await Promise.all(
      items.map(async ({ id, qty }) => {
        const document = await sanity.fetch<ArtworkStockDocument | null>(
        '*[_type == "artwork" && _id == $id][0]{ _id, _rev, stock }',
        { id },
      );

        if (!document || !Number.isInteger(document.stock) || document.stock < qty) {
          throw new InsufficientStockError(`Insufficient or missing stock for artwork ${id}`);
        }

        return { document, qty };
      }),
    );
  } catch (error) {
    console.error('Could not verify artwork stock for completed session.', {
      sessionId: session.id,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
    if (error instanceof InsufficientStockError) {
      await cancelAuthorization(stripe, paymentIntentId, session.id);
      return jsonResponse('Insufficient stock; authorization released.', 200);
    }
    return jsonResponse('Could not verify artwork stock; retry required.', 500);
  }

  try {
    // Atomically decrement every artwork and create an idempotency marker. This
    // prevents both partial multi-item decrements and duplicate webhook decrements.
    let transaction = sanity.transaction();
    for (const { document, qty } of stockDocuments) {
      transaction = transaction.patch(document._id, (patch) =>
        patch.ifRevisionId(document._rev).dec({ stock: qty }),
      );
    }
    transaction = transaction.create({
      _id: fulfillmentId,
      _type: 'stripeFulfillment',
      checkoutSessionId: session.id,
      paymentIntentId,
      eventId: event.id,
      createdAt: new Date().toISOString(),
    });
    await transaction.commit();
  } catch (error) {
    // A concurrent duplicate delivery can lose the marker create race after the
    // first transaction already claimed stock. In that case continue to capture.
    const fulfillment = await sanity.fetch<FulfillmentRecord | null>(
      '*[_id == $id][0]{ _id, _type, checkoutSessionId, paymentIntentId, eventId, createdAt }',
      { id: fulfillmentId },
    );
    if (fulfillment?._type === 'stripeFulfillment') {
      return capturePayment(stripe, paymentIntentId, session.id);
    }

    console.error('Stock claim failed for completed Checkout Session.', {
      sessionId: session.id,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
    const statusCode = typeof error === 'object' && error !== null && 'statusCode' in error
      ? error.statusCode
      : undefined;
    if (statusCode === 409) {
      await cancelAuthorization(stripe, paymentIntentId, session.id);
      return jsonResponse('Artwork no longer available; authorization released.', 200);
    }
    return jsonResponse('Could not claim artwork stock; retry required.', 500);
  }

  return capturePayment(stripe, paymentIntentId, session.id);
};

async function capturePayment(
  stripe: Stripe,
  paymentIntentId: string,
  sessionId: string,
): Promise<Response> {
  try {
    const intent = await stripe.paymentIntents.retrieve(paymentIntentId);
    if (intent.status === 'succeeded') return jsonResponse('Already captured.', 200);
    if (intent.status !== 'requires_capture') {
      throw new Error(`Unexpected PaymentIntent status: ${intent.status}`);
    }
    await stripe.paymentIntents.capture(paymentIntentId);
    return jsonResponse('Webhook processed.', 200);
  } catch (error) {
    console.error('Payment capture failed after stock was claimed.', {
      sessionId,
      paymentIntentId,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
    return jsonResponse('Payment capture failed; webhook retry required.', 500);
  }
}

async function cancelAuthorization(
  stripe: Stripe,
  paymentIntentId: string,
  sessionId: string,
): Promise<void> {
  try {
    const intent = await stripe.paymentIntents.retrieve(paymentIntentId);
    if (intent.status === 'canceled') return;
    if (intent.status !== 'requires_capture') {
      throw new Error(`Cannot cancel PaymentIntent with status ${intent.status}`);
    }
    await stripe.paymentIntents.cancel(paymentIntentId);
  } catch (error) {
    console.error('Could not cancel PaymentIntent authorization.', {
      sessionId,
      paymentIntentId,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
    throw error;
  }
}
