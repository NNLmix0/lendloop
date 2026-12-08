// Convex validates Clerk session tokens. The Clerk -> Convex integration adds
// `aud: "convex"` to the session token, which is the applicationID checked
// below. The issuer (the Clerk Frontend API URL) is a deployment env var;
// `pnpm bootstrap` copies it from .env.local.
const authConfig = {
  providers: [
    {
      domain: process.env.CLERK_JWT_ISSUER_DOMAIN,
      applicationID: "convex",
    },
  ],
};

export default authConfig;
