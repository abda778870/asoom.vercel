// Test-only subprocess guard. Throw on any attempted socket, HTTP, DNS or fetch.
import net from "node:net";
import tls from "node:tls";
import http from "node:http";
import https from "node:https";
import dns from "node:dns";
import { syncBuiltinESMExports } from "node:module";
const deny = () => {
  throw new Error("P01_NETWORK_ATTEMPT");
};
net.connect = net.createConnection = deny;
net.Socket.prototype.connect = deny;
tls.connect = deny;
http.request = http.get = deny;
https.request = https.get = deny;
dns.lookup = dns.resolve = deny;
globalThis.fetch = deny;
syncBuiltinESMExports();
