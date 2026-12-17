import type { Metadata } from 'next';
import { fetchPropertyBySlug } from '../../../../lib/listings';
import PropertyDetailClient from '../../../properties/[slug]/PropertyDetailClient';
import { propertyMetadata } from '../../../properties/[slug]/metadata';

export const revalidate = 60;

export async function generateMetadata({ params }: { params: { slug: string } }): Promise<Metadata> {
  return propertyMetadata(await fetchPropertyBySlug(params.slug), params.slug, 'es');
}

export default async function PropertyPageEs({ params }: { params: { slug: string } }) {
  const property = await fetchPropertyBySlug(params.slug);
  return <PropertyDetailClient property={property} locale="es" />;
}
