// The web version is served from a subfolder on GitHub Pages. Only the web build sets this path
// (see scripts/build-web.mjs), so phone builds keep loading their files from the usual place.
module.exports = ({ config }) => {
  const baseUrl = process.env.KRONA_WEB_BASE;
  return baseUrl ? { ...config, experiments: { ...config.experiments, baseUrl } } : config;
};
