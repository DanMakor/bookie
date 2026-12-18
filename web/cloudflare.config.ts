import { bindings, defineConfig } from 'cf/config';
import * as entrypoint from '@astrojs/cloudflare/entrypoints/server' with { type: 'cf-worker' };

export default defineConfig({
	worker: {
		name: "bookie",
		compatibilityDate: "2026-12-13",
		compatibilityFlags: ['global_fetch_strictly_public'],
		entrypoint,
    workersDev: true,
    previewUrls: false,
		env: {
			ASSETS: bindings.assets(),
      PUBLIC_SANITY_PROJECT_ID: bindings.text('i8vgo980'),
      PUBLIC_SANITY_DATASET: bindings.text('production'),
      STRIPE_SECRET_KEY: bindings.secret(),
      STRIPE_WEBHOOK_SECRET: bindings.secret(),
      PUBLIC_STRIPE_PUBLISHABLE_KEY: bindings.text('pk_test_51UnqPpC8wnSNeclEApZkElK6BbveVj4yeTGQfd0mCgAfTwXtKlfIhEOAW1DlLrSYhfs5kwYX5eaFPR4XcBZo2GxI007DmAN3AE'),
      SANITY_WRITE_TOKEN: bindings.secret(),
		},
		observability: {
			enabled: false,
		},
	},
});
