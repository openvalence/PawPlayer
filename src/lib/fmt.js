/** A byte count the way a person reads it. */
export const bytes = (n) => (n >= 2 ** 30 ? `${(n / 2 ** 30).toFixed(2)} GiB` : n >= 2 ** 20 ? `${(n / 2 ** 20).toFixed(1)} MiB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KiB` : `${n} B`);
/** A frame rate [n, d] as a number of frames a second. */
export const fpsText = (f) => (f ? `${+(f[0] / f[1]).toFixed(3)} fps (${f[0]}/${f[1]})` : 'unknown');
