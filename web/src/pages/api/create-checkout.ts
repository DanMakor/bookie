import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import Stripe from 'stripe';
import { createClient } from '@sanity/client';

export const prerender = false;

export type CreateCheckoutResponse =
  | { clientSecret: string; sessionId: string }
  | { error: string };

interface CartItemInput {
  id: string;
  quantity: number;
}

interface SanityArtwork {
  _id: string;
  title: string;
  price: number;
  stock: number;
  shippingTier: 'small' | 'medium' | 'large' | 'pickup';
  imageUrl?: string;
}

const TIER_RANK: Record<SanityArtwork['shippingTier'], number> = {
  pickup: 0,
  small: 1,
  medium: 2,
  large: 3,
};

function jsonResponse(body: CreateCheckoutResponse, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export const POST: APIRoute = async ({ request }) => {
  try {
    const stripeKey = env.STRIPE_SECRET_KEY;
    const projectId = env.PUBLIC_SANITY_PROJECT_ID;
    const dataset = env.PUBLIC_SANITY_DATASET || 'production';

    if (!stripeKey || !projectId) {
      return jsonResponse({ error: 'Server configuration error.' }, 500);
    }

    const body = await request.json() as { items: CartItemInput[] };
    const items: CartItemInput[] = body?.items;

    if (!Array.isArray(items) || items.length === 0) {
      return jsonResponse({ error: 'Your cart is empty.' }, 400);
    }

    const sanity = createClient({
      projectId,
      dataset,
      apiVersion: '2024-10-01',
      useCdn: false,
    });

    const ids = items.map((i) => i.id);
    const artworks = await sanity.fetch<SanityArtwork[]>(
      `*[_type == "artwork" && _id in $ids]{
        _id,
        title,
        price,
        stock,
        shippingTier,
        "imageUrl": image.asset->url
      }`,
      { ids }
    );

    const artworkMap = new Map(artworks.map((art) => [art._id, art]));
    const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = [];
    let highestTier: SanityArtwork['shippingTier'] = 'pickup';

    for (const item of items) {
      const art = artworkMap.get(item.id);
      if (!art) {
        return jsonResponse({ error: 'One or more artworks could not be found.' }, 404);
      }
      if (!Number.isInteger(item.quantity) || item.quantity < 1 || art.stock < item.quantity) {
        return jsonResponse(
          {
            error:
              art.stock === 0
                ? `"${art.title}" has just sold out.`
                : `Only ${art.stock} available for "${art.title}".`,
          },
          409
        );
      }

      if (TIER_RANK[art.shippingTier] > TIER_RANK[highestTier]) {
        highestTier = art.shippingTier;
      }

      lineItems.push({
        quantity: item.quantity,
        price_data: {
          currency: 'aud',
          unit_amount: Math.round(art.price * 100),
          product_data: {
            name: art.title,
            ...(art.imageUrl ? { images: [`${art.imageUrl}?w=600&auto=format`] } : {}),
          },
        },
      });
    }

    const stripe = new Stripe(stripeKey, {
      httpClient: Stripe.createFetchHttpClient(),
    });

    const origin = new URL(request.url).origin;

    const session = await stripe.checkout.sessions.create({
      ui_mode: 'form',
      mode: 'payment',
      line_items: lineItems,
      payment_intent_data: {
        capture_method: 'manual',
      },
      shipping_address_collection: {
        allowed_countries: ['AU', 'NZ', 'US', 'GB', 'CA', 'SG', 'JP'],
      },
      shipping_options: [
        {
          shipping_rate_data: {
            type: 'fixed_amount',
            fixed_amount: { amount: 0, currency: 'aud' },
            display_name:
              highestTier === 'pickup'
                ? 'Local Studio Pickup (VIC)'
                : 'Enter shipping address to calculate',
          },
        },
      ],
      metadata: {
        items: JSON.stringify(items.map((i) => ({ id: i.id, qty: i.quantity }))),
        shippingTier: highestTier,
      },
      return_url: `${origin}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
    });

    if (!session.client_secret) {
      return jsonResponse({ error: 'Stripe did not return a client secret.' }, 502);
    }

    return jsonResponse(
      { clientSecret: session.client_secret, sessionId: session.id },
      200
    );
  } catch (err: unknown) {
    console.error('Create checkout error:', err);
    const message = err instanceof Error ? err.message : 'Internal server error';
    return jsonResponse({ error: message }, 500);
  }
};
