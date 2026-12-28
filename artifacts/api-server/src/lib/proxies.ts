// What stands between a visitor and this server on Render: Cloudflare, then
// Render's own proxy on a private address. Express looks past these to see who
// is asking, so limits count each visitor and not the proxy they came through.
// The public ranges are Cloudflare's IPv4 ones (cloudflare.com/ips, read 28 Dec
// 2026). Its IPv6 ones are left out: programs hosted on Cloudflare call from
// them, and could then choose the address they are counted under. Visitors who
// come through a range missing here only share one count.
export const proxies = [
  "loopback",
  "linklocal",
  "uniquelocal",
  "100.64.0.0/10",
  "173.245.48.0/20",
  "103.21.244.0/22",
  "103.22.200.0/22",
  "103.31.4.0/22",
  "141.101.64.0/18",
  "108.162.192.0/18",
  "190.93.240.0/20",
  "188.114.96.0/20",
  "197.234.240.0/22",
  "198.41.128.0/17",
  "162.158.0.0/15",
  "104.16.0.0/13",
  "104.24.0.0/14",
  "172.64.0.0/13",
  "131.0.72.0/22",
];
