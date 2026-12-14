import type { MetadataRoute } from 'next';
import { siteUrl } from '@/lib/site';

/** Everyone is welcome to read the gym files, AI assistants and their crawlers included. Only the form's back end is off limits. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: '*', allow: '/', disallow: ['/api/'] }],
    sitemap: `${siteUrl()}/sitemap.xml`,
  };
}
