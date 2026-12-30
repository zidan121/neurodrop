// NEURO DROP signaling endpoint (Cloudflare Worker + Durable Objects).
// Deploy the Worker and attach the custom domain signal.neurocloud.my.id first.
window.NEURODROP_CONFIG = {
  signalUrl: "wss://signal.neurocloud.my.id"
};
