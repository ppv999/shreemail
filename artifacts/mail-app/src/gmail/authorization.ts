import { scopeFor, type Access } from "./client";
// Deployment opt-in only. No client ID, server secret or OAuth grant ships with the app.
export function publicClientId() {
  const id =
    document
      .querySelector<HTMLMetaElement>('meta[name="swift-google-client-id"]')
      ?.content.trim() ?? "";
  return /^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(id) ? id : "";
}
type Grant = { access_token: string; expires_in: number; error?: string };
type Identity = {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    include_granted_scopes: boolean;
    callback: (grant: Grant) => void;
    error_callback: () => void;
  }) => { requestAccessToken: () => void };
  hasGrantedAllScopes: (grant: Grant, scope: string) => boolean;
  revoke: (
    token: string,
    cb: (result: { successful: boolean }) => void,
  ) => void;
};
function identity() {
  return (window as Window & { google?: { accounts?: { oauth2?: Identity } } })
    .google?.accounts?.oauth2;
}
export async function prepare() {
  if (!publicClientId()) throw Error("Setup required.");
  if (!identity())
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => reject(Error("Cannot load Google sign-in."));
      document.head.append(script);
    });
  if (!identity()) throw Error("Google sign-in is unavailable.");
}
export function authorize(access: Access) {
  const oauth = identity(),
    client_id = publicClientId(),
    scope = scopeFor(access);
  return new Promise<{
    token: string;
    seconds: number;
    revoke: () => Promise<void>;
  }>((resolve, reject) => {
    if (!client_id || !oauth)
      return reject(Error("Google sign-in is not configured."));
    const cancel = () =>
      reject(
        Error("Connection cancelled or popup blocked. No mailbox was opened."),
      );
    oauth
      .initTokenClient({
        client_id,
        scope,
        include_granted_scopes: false,
        error_callback: cancel,
        callback: (grant) => {
          if (
            grant.error ||
            !grant.access_token ||
            !oauth.hasGrantedAllScopes(grant, scope)
          )
            return cancel();
          resolve({
            token: grant.access_token,
            seconds: Number(grant.expires_in),
            revoke: () =>
              new Promise((done, fail) =>
                oauth.revoke(grant.access_token, (r) =>
                  r.successful
                    ? done()
                    : fail(
                        Error(
                          "Could not revoke access. Remove Swift Mail from Google Account permissions.",
                        ),
                      ),
                ),
              ),
          });
        },
      })
      .requestAccessToken();
  });
}
