import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import Stripe from 'stripe';

export const prerender = false;

type ShippingTier = 'small' | 'medium' | 'large' | 'pickup';
type ShippingZone = 'vic' | 'au_metro' | 'au_regional' | 'nz' | 'intl';

const RATES: Record<Exclude<ShippingTier, 'pickup'>, Record<ShippingZone, number>> = {
  small:  { vic: 1500, au_metro: 2000, au_regional: 2800, nz: 3500, intl: 5500 },
  medium: { vic: 2500, au_metro: 3500, au_regional: 4500, nz: 6000, intl: 9500 },
  large:  { vic: 4500, au_metro: 6500, au_regional: 8500, nz: 12000, intl: 18000 },
};

function resolveZone(country?: string | null, state?: string | null): ShippingZone {
  if (country === 'AU') {
    const normalized = (state || '').trim().toUpperCase();
    if (normalized === 'VIC') return 'vic';
    if (['NSW', 'ACT', 'QLD', 'SA'].includes(normalized)) return 'au_metro';
    return 'au_regional'; // WA, NT, TAS
  }
  if (country === 'NZ') return 'nz';
  return 'intl';
}

export const POST: APIRoute = async ({ request }) => {
  try {
    const { checkout_session_id, shipping_details } = await request.json() as any;

    if (!checkout_session_id || !shipping_details?.address) {
      return new Response(
        JSON.stringify({ type: 'error', message: 'Missing shipping address details.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const stripe = new Stripe(env.STRIPE_SECRET_KEY, {
      httpClient: Stripe.createFetchHttpClient(),
    });

    // Retrieve session from Stripe to read trusted server-set metadata.shippingTier
    const session = await stripe.checkout.sessions.retrieve(checkout_session_id);
    const tier = (session.metadata?.shippingTier as ShippingTier) || 'medium';

    const { country, state } = shipping_details.address;
    const zone = resolveZone(country, state);

    const shippingOptions: Stripe.Checkout.SessionUpdateParams.ShippingOption[] = [];

    // Offer free studio pickup for VIC buyers or pickup-only pieces
    if (zone === 'vic' || tier === 'pickup') {
      shippingOptions.push({
        shipping_rate_data: {
          type: 'fixed_amount',
          fixed_amount: { amount: 0, currency: 'aud' },
          display_name: 'Local Studio Pickup (VIC)',
        },
      });
    }

    if (tier !== 'pickup') {
      const amount = RATES[tier][zone];
      const labels: Record<ShippingZone, string> = {
        vic: 'Victoria Courier Delivery',
        au_metro: 'AU Metro Shipping (NSW, ACT, QLD, SA)',
        au_regional: 'AU Regional Shipping (WA, NT, TAS)',
        nz: 'New Zealand Standard Shipping',
        intl: 'International Tracked Courier',
      };

      shippingOptions.push({
        shipping_rate_data: {
          type: 'fixed_amount',
          fixed_amount: { amount, currency: 'aud' },
          display_name: labels[zone],
        },
      });
    }

    await stripe.checkout.sessions.update(checkout_session_id, {
      shipping_options: shippingOptions,
    });

    return new Response(
      JSON.stringify({ type: 'object', value: { succeeded: true } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err: unknown) {
    console.error('Calculate shipping error:', err);
    const message = err instanceof Error ? err.message : 'Unable to calculate shipping.';
    return new Response(
      JSON.stringify({ type: 'error', message }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
};
