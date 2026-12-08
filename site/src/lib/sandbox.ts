/**
 * The sandbox copy of the website (npm run build:staging, published as
 * perfetto-site-staging for trying new features before they go live; see
 * site/wrangler.toml). It says SANDBOX on every page and keeps search engines
 * out. The real site (npm run build:cloudflare) never sets PUBLIC_SANDBOX.
 */
export const SANDBOX: boolean = import.meta.env.PUBLIC_SANDBOX === "on";
