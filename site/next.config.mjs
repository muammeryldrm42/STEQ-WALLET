/** Static site: `npm run build` writes plain HTML to out/, which Vercel serves as is. */
const nextConfig = {
  output: 'export',
  images: { unoptimized: true },
};
export default nextConfig;
