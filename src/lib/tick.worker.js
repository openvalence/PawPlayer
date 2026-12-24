// tick.worker.js -- device.js every(): a timer in a worker, which keeps its pace while the window is hidden.
self.onmessage = (e) => setInterval(() => self.postMessage(0), e.data);
