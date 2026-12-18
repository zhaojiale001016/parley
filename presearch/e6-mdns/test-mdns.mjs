import Bonjour from "bonjour-service";
const bonjour = new Bonjour.default ? new Bonjour.default() : new Bonjour();

// publish a fake parley hub
const service = bonjour.publish({ name: "parley-test-hub", type: "parley", port: 8399, protocol: "tcp" });
console.log("published _parley._tcp.local");

const start = Date.now();
// discover it back
const browser = bonjour.find({ type: "parley" }, (svc) => {
  console.log(`DISCOVERED in ${Date.now() - start}ms:`, svc.name, svc.host, svc.port, JSON.stringify(svc.addresses?.slice(0,2)));
  browser.stop();
  bonjour.destroy();
  process.exit(0);
});
setTimeout(() => { console.log("TIMEOUT: no discovery in 5s"); bonjour.destroy(); process.exit(1); }, 5000);
