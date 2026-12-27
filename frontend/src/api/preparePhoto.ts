/** Resize once before transmission; the server independently checks the image. */
export async function preparePhoto(file: File): Promise<File> {
  if (!['image/jpeg', 'image/png'].includes(file.type)) throw new Error('Choose a JPEG or PNG image.')
  if (file.size > 8 * 1024 * 1024) throw new Error('Choose an image under 8 MB.')
  const image = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  try {
    const scale = Math.min(1, 1200 / Math.max(image.width, image.height))
    canvas.width = Math.max(1, Math.round(image.width * scale))
    canvas.height = Math.max(1, Math.round(image.height * scale))
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) throw new Error('Could not prepare the photo.')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    let blob: Blob | null = null
    for (const quality of [0.8, 0.65, 0.5, 0.35]) {
      blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality))
      if (blob && blob.size <= 200_000) break
    }
    if (!blob) throw new Error('Could not compress the photo.')
    return new File([blob], 'article.jpg', { type: 'image/jpeg' })
  } finally {
    image.close()
    canvas.width = canvas.height = 0
  }
}
