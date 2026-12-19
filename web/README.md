# Astro Starter Kit: Minimal

```sh
npm create astro@latest -- --template minimal
```

> 🧑‍🚀 **Seasoned astronaut?** Delete this file. Have fun!

## Stripe webhooks

The checkout API creates Stripe Checkout Sessions with manual payment capture. The
`POST /api/stripe-webhook` endpoint listens for `checkout.session.completed`,
claims artwork stock atomically in Sanity, then captures the authorized payment.
Configure the Stripe endpoint to send that event to
`https://<your-domain>/api/stripe-webhook` and set its signing secret as
`STRIPE_WEBHOOK_SECRET` in the Cloudflare Worker environment. Also configure
`STRIPE_SECRET_KEY`, `SANITY_WRITE_TOKEN`, `PUBLIC_SANITY_PROJECT_ID`, and
`PUBLIC_SANITY_DATASET` there.

For local testing, start the site with `npm run dev`, then in another terminal run:

```sh
stripe listen --forward-to localhost:4321/api/stripe-webhook
```

Copy the `whsec_...` value printed by Stripe CLI into the local `.dev.vars` as
`STRIPE_WEBHOOK_SECRET`, then restart the dev server. Keep `.dev.vars` and all
Stripe/Sanity secrets out of source control. In Stripe Dashboard, enable
`checkout.session.completed` for the production endpoint.

## 🚀 Project Structure

Inside of your Astro project, you'll see the following folders and files:

```text
/
├── public/
├── src/
│   └── pages/
│       └── index.astro
└── package.json
```

Astro looks for `.astro` or `.md` files in the `src/pages/` directory. Each page is exposed as a route based on its file name.

There's nothing special about `src/components/`, but that's where we like to put any Astro/React/Vue/Svelte/Preact components.

Any static assets, like images, can be placed in the `public/` directory.

## 🧞 Commands

All commands are run from the root of the project, from a terminal:

| Command                   | Action                                           |
| :------------------------ | :----------------------------------------------- |
| `npm install`             | Installs dependencies                            |
| `npm run dev`             | Starts local dev server at `localhost:4321`      |
| `npm run build`           | Build your production site to `./dist/`          |
| `npm run preview`         | Preview your build locally, before deploying     |
| `npm run astro ...`       | Run CLI commands like `astro add`, `astro check` |
| `npm run astro -- --help` | Get help using the Astro CLI                     |

## 👀 Want to learn more?

Feel free to check [our documentation](https://docs.astro.build) or jump into our [Discord server](https://astro.build/chat).
