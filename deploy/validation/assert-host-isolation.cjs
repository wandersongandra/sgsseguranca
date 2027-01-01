const net = require("node:net");

function assertNotReachable(host, port, label) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (error) reject(error);
      else resolve();
    };

    socket.setTimeout(2000);
    socket.once("connect", () =>
      finish(new Error(label + " accepted a connection")),
    );
    socket.once("timeout", () => finish());
    socket.once("error", (error) => {
      if (
        error.code === "ECONNREFUSED" ||
        error.code === "EHOSTUNREACH" ||
        error.code === "ENETUNREACH" ||
        error.code === "EACCES" ||
        error.code === "ETIMEDOUT"
      )
        finish();
      else finish(new Error("localhost port probe failed with " + error.code));
    });
  });
}

(async () => {
  const services = [
    { name: "postgres", port: 5432, ips: process.env.SGS_CI_POSTGRES_IPS },
    { name: "redis", port: 6379, ips: process.env.SGS_CI_REDIS_IPS },
    {
      name: "redis-cache",
      port: 6379,
      ips: process.env.SGS_CI_REDIS_CACHE_IPS,
    },
  ];

  for (const service of services) {
    if (!service.ips)
      throw new Error(service.name + " container IPs are required");
    await assertNotReachable(
      "127.0.0.1",
      service.port,
      "localhost port " + service.port,
    );
    console.log(
      "PASS localhost port " + service.port + " has no published service",
    );

    for (const ip of service.ips.split(/\s+/).filter(Boolean)) {
      await assertNotReachable(
        ip,
        service.port,
        service.name + " container IP " + ip,
      );
      console.log(
        "PASS host cannot reach " + service.name + " container network",
      );
    }
  }
})().catch((error) => {
  console.error(
    "FAIL " + (error instanceof Error ? error.message : "unknown error"),
  );
  process.exitCode = 1;
});
