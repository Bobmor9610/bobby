// TCP proxy adding a one-way delay in each direction (RTT = 2 x delay). Local bench only.
import net from "node:net";
const [listenPort, host, port, delayMs] = process.argv.slice(2).map((v, i) => i === 1 ? v : Number(v));
net.createServer((client) => {
  const upstream = net.connect(port, host);
  const pipe = (from, to) => from.on("data", (d) => setTimeout(() => to.write(d), delayMs));
  pipe(client, upstream); pipe(upstream, client);
  const close = () => { client.destroy(); upstream.destroy(); };
  client.on("error", close); upstream.on("error", close); client.on("close", close); upstream.on("close", close);
}).listen(listenPort, "127.0.0.1", () => console.log(`proxy ${listenPort} -> ${host}:${port} +${delayMs}ms each way`));
