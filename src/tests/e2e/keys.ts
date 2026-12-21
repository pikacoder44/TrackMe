import crypto from "node:crypto";

// Test-only values for the throwaway local stack. Not secrets.
const jwtSecret = "trackme-e2e-secret-trackme-e2e-secret-0123456789";
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
function jwt(role: string) {
  const head = b64({ alg: "HS256", typ: "JWT" });
  const body = b64({ role, iss: "trackme-e2e", exp: 4102444800 });
  const sig = crypto.createHmac("sha256", jwtSecret).update(`${head}.${body}`).digest("base64url");
  return `${head}.${body}.${sig}`;
}

export const E2E = {
  appUrl: "http://127.0.0.1:3100",
  apiUrl: "http://127.0.0.1:54321",
  dbPort: 54329,
  jwtSecret,
  anonKey: jwt("anon"),
  serviceKey: jwt("service_role"),
};
