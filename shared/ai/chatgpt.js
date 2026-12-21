// The worker owns sign-in, so closing the toolbar popup cannot interrupt OAuth.
export const PORT = 'spelt-chatgpt';
let workerRequest;

export function setWorkerRequest(handler) {
  workerRequest = handler;
}

export function chatGPT(request, onChunk) {
  if (workerRequest) return workerRequest(request, onChunk);
  return new Promise((resolve, reject) => {
    const port = chrome.runtime.connect({ name: PORT });
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      reject(new Error('Lost the connection to Spelt. Reopen the extension and try again.'));
    });
    port.onMessage.addListener(message => {
      if ('partial' in message) return onChunk?.(message.partial);
      if (message.error) reject(new Error(message.error));
      else resolve(message.value);
      port.disconnect();
    });
    port.postMessage(request);
  });
}
