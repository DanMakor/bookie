import {ImageIcon} from '@sanity/icons/Image'
import {defineField, defineType} from 'sanity'

export const artwork = defineType({
  name: 'artwork',
  title: 'Artwork',
  type: 'document',
  icon: ImageIcon,
  fields: [
    defineField({
      name: 'title',
      type: 'string',
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'slug',
      type: 'slug',
      options: {
        source: 'title',
        maxLength: 96,
      },
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'images',
      title: 'Artwork images',
      type: 'array',
      of: [
        defineField({
          name: 'artworkImage',
          type: 'image',
          options: {hotspot: true},
        }),
      ],
      validation: (rule) => rule.required().min(1).max(4),
    }),
    defineField({
      name: 'price',
      title: 'Price (AUD)',
      type: 'number',
      validation: (rule) => rule.required().min(0),
    }),
    defineField({
      name: 'stock',
      type: 'number',
      initialValue: 1,
      validation: (rule) => rule.required().integer().min(0),
    }),
    defineField({
      name: 'shippingTier',
      title: 'Shipping tier',
      type: 'string',
      options: {
        list: [
          {title: 'Small', value: 'small'},
          {title: 'Medium', value: 'medium'},
          {title: 'Large', value: 'large'}
        ],
        layout: 'radio',
      },
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'dimensions',
      title: 'Dimensions',
      type: 'string',
      description: 'Example: 60 x 90 cm',
    })
  ],
  preview: {
    select: {
      title: 'title',
      media: 'images.0',
      subtitle: 'price',
    },
    prepare(selection) {
      const price = selection.subtitle
      return {
        title: selection.title,
        subtitle: typeof price === 'number' ? `AUD ${price.toFixed(2)}` : 'No price',
        media: selection.media,
      }
    },
  },
})
