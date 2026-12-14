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
		},
		observability: {
			enabled: false,
		},
	},
});
