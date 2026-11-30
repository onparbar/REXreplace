import openNextWorker from "./.open-next/worker.js";

export {
  BucketCachePurge,
  DOQueueHandler,
  DOShardedTagCache,
} from "./.open-next/worker.js";

const secureOpenNextWorker = {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.hostname === "onparbookings.com" && url.protocol === "http:") {
      url.protocol = "https:";
      return new Response(null, {
        status: 308,
        headers: {
          Location: url.toString(),
          "Cache-Control": "public, max-age=86400",
        },
      });
    }

    return openNextWorker.fetch(request, env, ctx);
  },
  async scheduled(_controller, env, ctx) {
    for (const path of ["reconcile-payments", "cleaning-push"]) {
      const request = new Request(
        `https://onparbookings.com/api/internal/${path}`,
        {
          method: "POST",
          headers: {
            "x-onpar-internal-secret": env.STAFF_AUTH_SECRET,
          },
        },
      );
      ctx.waitUntil(
        openNextWorker.fetch(request, env, ctx).then((response) => {
          if (!response.ok) {
            throw new Error(`${path} failed (${response.status})`);
          }
        }),
      );
    }
  },
};

export default secureOpenNextWorker;
