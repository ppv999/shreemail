// Never derive an issuer from an arbitrary Host or forwarded header.
const host = process.env.MCP_PUBLIC_ORIGIN;
const allowed =
  process.env.NODE_ENV === "production"
    ? /^https:\/\/[\w.-]+$/
    : /^(https:\/\/[\w.-]+|http:\/\/localhost(:\d+)?)$/;
/** The address people open, such as https://mail.example.com, or nothing. */
export const origin = host && allowed.test(host) ? host : "";
