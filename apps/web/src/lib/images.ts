/** Company logos are stored as PNGs under /company-logos, with a same-name
 *  .webp sibling generated alongside them (WebP is ~6x smaller for these flat
 *  brand marks). Components offer the WebP first through <picture> and keep
 *  the PNG as the built-in fallback, so any client that cannot decode WebP
 *  still shows the logo. Only same-origin .png paths are rewritten; anything
 *  else (external URLs, other formats) falls back to the original. */
export function webpSource(logoUrl: string): string | null {
  return /\.png$/i.test(logoUrl) ? logoUrl.replace(/\.png$/i, '.webp') : null;
}
