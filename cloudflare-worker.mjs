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
};

export default secureOpenNextWorker;
