import type { Metadata } from 'next';
import type { Property } from '../../../lib/listings';
import { getDictionary, getPropertyPath, type Locale } from '../../../lib/i18n';

const SITE_URL = 'https://www.appreciate.io';
const DEFAULT_OG = `${SITE_URL}/hero-building.webp`;

/** Shared SEO/share-preview metadata for /properties/<slug> and /es/properties/<slug>. */
export function propertyMetadata(property: Property | null, slug: string, locale: Locale): Metadata {
  const t = getDictionary(locale);
  const languages = { en: getPropertyPath('en', slug), es: getPropertyPath('es', slug) };
  if (!property) {
    return {
      title: `${t.property.noUnitsTitle} · Appreciate Property Management`,
      alternates: { languages },
      robots: { index: false },
    };
  }
  const rent =
    property.minRent === property.maxRent
      ? `$${property.minRent.toLocaleString()}`
      : `$${property.minRent.toLocaleString()}–$${property.maxRent.toLocaleString()}`;
  const location = [property.city, property.state].filter(Boolean).join(', ');
  const title = `${property.name} · ${location} · Appreciate Property Management`;
  const description = `${property.name}, ${location}. ${t.property.unitsSummary(property.units.length, rent)}.`;
  const image = property.photos[0] || DEFAULT_OG;
  const path = getPropertyPath(locale, slug);
  return {
    metadataBase: new URL(SITE_URL),
    title,
    description,
    alternates: { canonical: path, languages },
    openGraph: {
      title,
      description,
      url: path,
      siteName: 'Appreciate Property Management',
      locale: locale === 'es' ? 'es_US' : 'en_US',
      type: 'website',
      images: [{ url: image, alt: property.name }],
    },
    twitter: { card: 'summary_large_image', title, description, images: [image] },
  };
}
