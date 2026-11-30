import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const config = JSON.parse(readFileSync("vercel.json", "utf8"));

function route(path: string) {
  const rule = config.routes.find((candidate: { src: string }) => new RegExp(`^${candidate.src}$`).test(path));
  const match = path.match(new RegExp(`^${rule.src}$`))!;
  const destination = (rule.dest ?? rule.headers.Location).replace(/\$(\d+)/g, (_: string, n: string) => match[Number(n)] ?? "");
  return { destination, status: rule.status, rule };
}

it("does not deploy an independent booking application on Vercel", () => {
  expect(config.framework).toBeNull();
  expect(config.buildCommand).toBe("");
  expect(config.installCommand).toBe("");
  expect(config.outputDirectory).toBe("deployment/vercel-legacy");
  expect(config.functions).toBeUndefined();
});

it.each(["/checkin", "/checkin/payment-link-sent", "/staff", "/admin", "/modify", "/book", "/payment-confirmed", "/"])("redirects legacy page %s to Cloudflare", path => {
  expect(route(path)).toMatchObject({ destination: `https://onparbookings.com${path}`, status: 307 });
});

it.each(["/api/checkin", "/api/room-cleaning-alerts", "/api/singa/rooms", "/api/reservations/booking/modify", "/api/gotab/return", "/api/webhooks/gotab", "/api/vip-prep", "/api/staff/login"])("proxies legacy API %s instead of executing stale code or a browser redirect", path => {
  const match = route(path);
  expect(match.destination).toBe(`https://onparbookings.com${path}`);
  expect(match.status).toBeUndefined();
  expect(match.rule.headers?.Location).toBeUndefined();
});
