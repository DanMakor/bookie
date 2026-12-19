import {createClient} from '@sanity/client'
import {createImageUrlBuilder} from '@sanity/image-url'

const projectId = import.meta.env.PUBLIC_SANITY_PROJECT_ID || 'i8vgo980'
const dataset = import.meta.env.PUBLIC_SANITY_DATASET || 'production'

export const sanityClient = createClient({
  projectId,
  dataset,
  apiVersion: '2026-12-13',
  useCdn: true,
})

const imageBuilder = createImageUrlBuilder(sanityClient)

export function artworkImageUrl(source: unknown, width = 600, height = 600) {
  return imageBuilder
    .image(source as Parameters<typeof imageBuilder.image>[0])
    .width(width)
    .height(height)
    .fit('crop')
    .quality(width > 600 ? 85 : 80)
    .auto('format')
    .url()
}

export function artworkDetailImageUrl(source: unknown, width = 1200) {
  return imageBuilder
    .image(source as Parameters<typeof imageBuilder.image>[0])
    .width(width)
    .quality(width >= 2400 ? 92 : 85)
    .auto('format')
    .url()
}

export type Artwork = {
  _id: string
  title: string
  slug: string
  image?: unknown
  images?: unknown[]
  price: number
  stock: number
  dimensions?: string
  shippingTier: 'small' | 'medium' | 'large'
}
