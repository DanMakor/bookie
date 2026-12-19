import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import Stripe from 'stripe';
import { createClient } from '@sanity/client';

export const prerender = false;

export type CreateCheckoutResponse =
  | { url: string }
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
  shippingTier: 'small' | 'medium' | 'large';
  imageUrl?: string;
}

// Starter flat rates in AUD cents; adjust these to match packed postage costs.
const SHIPPING_RATES: Record<SanityArtwork['shippingTier'], number> = {
  small: 1200,
  medium: 1800,
  large: 2500,
};

const TIER_RANK: Record<SanityArtwork['shippingTier'], number> = {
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

    const body = await request.json() as { items?: CartItemInput[] };
    const items = body?.items;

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
        "imageUrl": coalesce(images[0].asset->url, image.asset->url)
      }`,
      { ids }
    );

    const artworkMap = new Map(artworks.map((art) => [art._id, art]));
    const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = [];
    let highestTier: SanityArtwork['shippingTier'] = 'small';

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
      mode: 'payment',
      line_items: lineItems,
      payment_intent_data: {
        capture_method: 'manual',
      },
      shipping_address_collection: {
        allowed_countries: ['AU'],
      },
      shipping_options: [
        {
          shipping_rate_data: {
            type: 'fixed_amount',
            fixed_amount: { amount: SHIPPING_RATES[highestTier], currency: 'aud' },
            display_name: `Standard shipping — ${highestTier} artwork`,
          },
        },
      ],
      metadata: {
        items: JSON.stringify(items.map((i) => ({ id: i.id, qty: i.quantity }))),
        shippingTier: highestTier,
      },
      success_url: `${origin}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/cart`,
    });

    if (!session.url) {
      return jsonResponse({ error: 'Stripe did not return a checkout URL.' }, 502);
    }

    return jsonResponse({ url: session.url }, 200);
  } catch (err: unknown) {
    console.error('Create checkout error:', err);
    return jsonResponse({ error: 'Unable to start checkout. Please try again.' }, 500);
  }
};
