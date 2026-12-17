'use client';

import { useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import PublicNav from '../../../components/public/PublicNav';
import PublicFooter from '../../../components/public/PublicFooter';
import PhotoLightbox from '../../../components/public/PhotoLightbox';
import InquiryModal from '../../../components/public/InquiryModal';
import PhoneLink from '../../../components/public/PhoneLink';
import { PhotoGallery } from '../../listings/[id]/ListingDetailClient';
import {
  TENANT_PORTAL_URL,
  LEASING_PHONE,
  formatAvailability,
  type Property,
} from '../../../lib/listings';
import { getDictionary, getListingPath, type Locale } from '../../../lib/i18n';

interface Props {
  property: Property | null;
  locale: Locale;
}

function rentLabel(p: Property): string {
  if (p.minRent === p.maxRent) return '$' + p.minRent.toLocaleString();
  return `$${p.minRent.toLocaleString()} – $${p.maxRent.toLocaleString()}`;
}

/**
 * Property page: every available unit at one property, with the property's
 * pooled photos, description, contact actions and map. Each unit row opens
 * that unit's own page.
 */
export default function PropertyDetailClient({ property, locale }: Props) {
  const t = getDictionary(locale);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState(0);
  const [inquiryMode, setInquiryMode] = useState<'tour' | 'question' | null>(null);

  if (!property) {
    return (
      <main className="min-h-screen bg-[#FAFAF7] text-[#0A0A0A]">
        <PublicNav locale={locale} />
        <section className="max-w-[720px] mx-auto px-6 py-28 text-center">
          <p className="font-[var(--font-fraunces)] text-[30px] leading-tight mb-3">
            {t.property.noUnitsTitle}
          </p>
          <p className="text-[15px] text-[#0A0A0A]/60 mb-8">{t.property.noUnitsBody}</p>
          <div className="flex flex-wrap justify-center gap-3">
            <Link
              href={getListingPath(locale)}
              className="inline-flex items-center px-6 py-3.5 rounded-full bg-[#0A0A0A] text-white text-[14px] font-medium hover:bg-[#06b6d4] transition-colors"
            >
              {t.property.seeAllRentals}
            </Link>
            <PhoneLink
              locale={locale}
              className="inline-flex items-center px-6 py-3.5 rounded-full border border-[#0A0A0A]/15 text-[14px] font-medium hover:bg-[#0A0A0A] hover:text-white transition-colors"
            >
              {LEASING_PHONE}
            </PhoneLink>
          </div>
        </section>
        <PublicFooter locale={locale} />
      </main>
    );
  }

  const first = property.units[0];
  // Longest marketing copy among the units describes the property best.
  const description = property.units
    .map(u => u.marketing_description?.trim() || '')
    .sort((a, b) => b.length - a.length)[0];
  const fullAddress = [property.address, property.city, property.state, property.zip]
    .filter(Boolean)
    .join(', ');
  const rent = rentLabel(property);

  return (
    <main className="min-h-screen bg-[#FAFAF7] text-[#0A0A0A]">
      <PublicNav locale={locale} />

      <div className="max-w-[1280px] mx-auto px-6 lg:px-10 pt-8 pb-4">
        <Link
          href={getListingPath(locale)}
          className="inline-flex items-center gap-1.5 text-[13px] text-[#0A0A0A]/60 hover:text-[#0A0A0A] transition-colors"
        >
          {t.detail.backAll}
        </Link>
      </div>

      <section className="max-w-[1280px] mx-auto px-6 lg:px-10 pt-2">
        <PhotoGallery
          photos={property.photos}
          address={property.name}
          onOpen={idx => {
            setLightboxIndex(idx);
            setLightboxOpen(true);
          }}
          locale={locale}
        />
      </section>

      <section className="max-w-[1280px] mx-auto px-6 lg:px-10 pt-10 pb-6 grid md:grid-cols-3 gap-10">
        <div className="md:col-span-2">
          <p className="text-[12px] uppercase tracking-[0.15em] text-[#0A0A0A]/50 mb-3">
            {property.city}, {property.state} {property.zip}
          </p>
          <h1 className="font-[var(--font-fraunces)] text-[40px] md:text-[52px] leading-[1] tracking-[-0.02em] text-[#0A0A0A] mb-2">
            {property.name}
          </h1>
          {property.name !== property.address && (
            <p className="text-[15px] text-[#0A0A0A]/60 mb-1">{property.addresses.join(' · ')}</p>
          )}
          <p className="text-[17px] text-[#0A0A0A]/65 mb-8">
            {t.property.unitsSummary(property.units.length, rent)}
          </p>

          <h2 className="font-[var(--font-fraunces)] text-[26px] text-[#0A0A0A] mb-4">
            {t.property.unitsHeading}
          </h2>
          <div className="bg-white border border-black/5 rounded-2xl overflow-hidden mb-10">
            {property.units.map(unit => (
              <Link
                key={unit.id}
                href={getListingPath(locale, unit.id)}
                className="group flex items-center gap-4 px-4 py-4 border-t first:border-t-0 border-black/5 hover:bg-black/[0.02] transition-colors"
              >
                <div className="relative w-24 h-20 md:w-32 md:h-24 shrink-0 rounded-xl overflow-hidden bg-[#F1F0EC]">
                  {(unit.default_photo_url || unit.photos[0]) && (
                    <Image
                      src={unit.default_photo_url || unit.photos[0]}
                      alt={unit.address}
                      fill
                      sizes="128px"
                      className="object-cover group-hover:scale-[1.04] transition-transform duration-500"
                      unoptimized
                    />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-medium text-[#0A0A0A] mb-0.5">
                    {t.detail.unitSpec(unit.bedrooms, unit.bathrooms, unit.square_feet.toLocaleString())}
                  </p>
                  <p className="text-[12px] text-[#0A0A0A]/55 truncate">
                    {[property.addresses.length > 1 ? unit.address : null, formatAvailability(unit.available_on, 'short', locale)]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  <p className="text-[12px] font-medium text-[#0891b2] mt-1.5 group-hover:underline">
                    {t.property.viewUnit} →
                  </p>
                </div>
                <p className="font-[var(--font-fraunces)] text-[22px] text-[#0A0A0A] tabular-nums shrink-0">
                  {unit.rent_range}
                  <span className="text-[11px] font-sans text-[#0A0A0A]/45 ml-0.5">{t.card.perMonth}</span>
                </p>
              </Link>
            ))}
          </div>

          {description && (
            <div className="text-[16px] leading-[1.65] text-[#0A0A0A]/80 max-w-[620px] whitespace-pre-line">
              {description}
            </div>
          )}
        </div>

        <aside className="md:col-span-1">
          <div className="md:sticky md:top-24 bg-white border border-black/5 rounded-2xl p-7 shadow-[0_4px_12px_-4px_rgba(10,10,10,0.08)]">
            <div className="flex items-baseline gap-1 mb-1 flex-wrap">
              <p className={`font-[var(--font-fraunces)] leading-none text-[#0A0A0A] whitespace-nowrap ${property.minRent === property.maxRent ? 'text-[38px]' : 'text-[28px]'}`}>{rent}</p>
              <p className="text-[14px] text-[#0A0A0A]/50">{t.detail.perMonthLong}</p>
            </div>
            <p className="text-[13px] text-[#0A0A0A]/60 mb-6">{t.card.unitsAvailable(property.units.length)}</p>

            <button
              type="button"
              onClick={() => setInquiryMode('tour')}
              className="flex items-center justify-center w-full px-4 py-3.5 rounded-full bg-[#0A0A0A] text-white text-[14px] font-medium hover:bg-[#06b6d4] transition-colors"
            >
              {t.inquiry.scheduleTour}
            </button>
            <PhoneLink
              locale={locale}
              className="flex items-center justify-center gap-2 w-full mt-2.5 px-4 py-3.5 rounded-full border border-[#0A0A0A]/15 text-[14px] font-medium text-[#0A0A0A] hover:bg-[#0A0A0A] hover:text-white transition-colors"
            >
              {LEASING_PHONE}
            </PhoneLink>
            <p className="mt-1.5 text-center text-[12px] text-[#0A0A0A]/50">{t.property.callAbout}</p>
            <button
              type="button"
              onClick={() => setInquiryMode('question')}
              className="block w-full mt-1 text-center text-[12px] font-medium text-[#0891b2] hover:underline"
            >
              {t.inquiry.askQuestion}
            </button>
            <a
              href={TENANT_PORTAL_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center w-full mt-2.5 px-4 py-3 rounded-full border border-black/10 text-[13px] text-[#0A0A0A] hover:bg-black/[0.03] transition-colors"
            >
              {t.detail.portalTenant}
            </a>
          </div>
        </aside>
      </section>

      <section className="max-w-[1280px] mx-auto px-6 lg:px-10 pt-10 pb-6">
        <div className="flex items-end justify-between mb-5">
          <h2 className="font-[var(--font-fraunces)] text-[26px] text-[#0A0A0A]">{t.detail.location}</h2>
          <a
            href={`https://maps.google.com/?q=${encodeURIComponent(fullAddress)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[13px] text-[#0A0A0A]/60 hover:text-[#0A0A0A]"
          >
            {t.detail.openMaps}
          </a>
        </div>
        <div className="rounded-2xl overflow-hidden border border-black/5 h-[380px] relative bg-[#F1F0EC]">
          <iframe
            title="map"
            width="100%"
            height="100%"
            loading="lazy"
            style={{ border: 0 }}
            src={`https://www.openstreetmap.org/export/embed.html?bbox=${property.longitude - 0.01}%2C${property.latitude - 0.005}%2C${property.longitude + 0.01}%2C${property.latitude + 0.005}&layer=mapnik&marker=${property.latitude}%2C${property.longitude}`}
          />
        </div>
      </section>

      <PublicFooter locale={locale} />

      <PhotoLightbox
        photos={property.photos}
        alt={property.name}
        open={lightboxOpen}
        onClose={() => setLightboxOpen(false)}
        initialIndex={lightboxIndex}
        locale={locale}
      />

      {/* Tours and questions attach to the soonest-available unit; the
          leasing team sees the property from it. */}
      <InquiryModal
        open={inquiryMode !== null}
        onClose={() => setInquiryMode(null)}
        listingId={first.id}
        mode={inquiryMode ?? 'tour'}
        locale={locale}
      />
    </main>
  );
}
