package com.clothshop.catalog.service;

import com.clothshop.catalog.domain.ProductVariant;
import com.clothshop.catalog.repository.ProductVariantRepository;
import com.clothshop.common.ApiException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.S3Configuration;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import software.amazon.awssdk.services.s3.model.DeleteObjectRequest;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;
import software.amazon.awssdk.services.s3.presigner.model.GetObjectPresignRequest;

import javax.imageio.ImageIO;
import javax.imageio.ImageReader;
import javax.imageio.ImageWriteParam;
import javax.imageio.ImageWriter;
import javax.imageio.stream.ImageInputStream;
import javax.imageio.stream.ImageOutputStream;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Semaphore;

@Service
public class ArticlePhotoService {
    public record PhotoResponse(String url) {}
    private record PhotoKey(Long productId, Long colourId) {}

    private final ProductVariantRepository variants;
    private final JdbcTemplate jdbc;
    private final S3Client s3;
    private final S3Presigner presigner;
    private final String bucket;
    private final Semaphore uploadPermit = new Semaphore(1, true);

    public ArticlePhotoService(ProductVariantRepository variants, JdbcTemplate jdbc,
            @Value("${app.photos.bucket}") String bucket,
            @Value("${app.photos.endpoint}") String endpoint,
            @Value("${app.photos.region}") String region,
            @Value("${app.photos.access-key}") String accessKey,
            @Value("${app.photos.secret-key}") String secretKey) {
        this.variants = variants;
        this.jdbc = jdbc;
        this.bucket = bucket;
        if (endpoint.isBlank() || region.isBlank() || accessKey.isBlank() || secretKey.isBlank()) {
            this.s3 = null;
            this.presigner = null;
        } else {
            var credentials = StaticCredentialsProvider.create(AwsBasicCredentials.create(accessKey, secretKey));
            var pathStyle = S3Configuration.builder().pathStyleAccessEnabled(true).build();
            this.s3 = S3Client.builder().endpointOverride(URI.create(endpoint)).region(Region.of(region))
                    .credentialsProvider(credentials).serviceConfiguration(pathStyle).build();
            this.presigner = S3Presigner.builder().endpointOverride(URI.create(endpoint)).region(Region.of(region))
                    .credentialsProvider(credentials).serviceConfiguration(pathStyle).build();
        }
    }

    public PhotoResponse upload(Long variantId, MultipartFile file) {
        if (!uploadPermit.tryAcquire()) {
            throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "PHOTO_BUSY", "Another photo is uploading. Please retry shortly.");
        }
        try {
            return uploadOne(variantId, file);
        } finally {
            uploadPermit.release();
        }
    }

    private PhotoResponse uploadOne(Long variantId, MultipartFile file) {
        requireStorage();
        ProductVariant variant = variants.findDetailById(variantId).orElseThrow(() -> ApiException.notFound("Article"));
        if (file.isEmpty() || file.getSize() > 8_000_000) {
            throw ApiException.badRequest("PHOTO_SIZE", "Choose an image smaller than 8 MB.");
        }
        byte[] jpeg = normalize(file);
        String key = "articles/" + variant.getProduct().getId() + "/" + variant.getColour().getId()
                + "/" + UUID.randomUUID() + ".jpg";
        s3.putObject(PutObjectRequest.builder().bucket(bucket).key(key).contentType("image/jpeg")
                .cacheControl("private, max-age=3600").build(), RequestBody.fromBytes(jpeg));
        try {
            String previous = keyFor(variant);
            String actor = ((Jwt) SecurityContextHolder.getContext().getAuthentication().getPrincipal()).getSubject();
            jdbc.update("insert into article_photo(product_id,colour_id,object_key,content_type,size_bytes,uploaded_by) "
                    + "values(?,?,?,?,?,?) on conflict(product_id,colour_id) do update set object_key=excluded.object_key, "
                    + "content_type=excluded.content_type,size_bytes=excluded.size_bytes,uploaded_by=excluded.uploaded_by,uploaded_at=now()",
                    variant.getProduct().getId(), variant.getColour().getId(), key, "image/jpeg", jpeg.length, actor);
            if (previous != null) enqueueCleanup(previous);
            return new PhotoResponse(signedUrl(key));
        } catch (RuntimeException failure) {
            enqueueCleanup(key);
            throw failure;
        }
    }

    public void remove(Long variantId) {
        ProductVariant variant = variants.findDetailById(variantId).orElseThrow(() -> ApiException.notFound("Article"));
        String previous = keyFor(variant);
        if (previous == null) return;
        jdbc.update("delete from article_photo where product_id=? and colour_id=?",
                variant.getProduct().getId(), variant.getColour().getId());
        enqueueCleanup(previous);
    }

    public String urlFor(ProductVariant variant) {
        if (presigner == null) return null;
        String key = keyFor(variant);
        return key == null ? null : signedUrl(key);
    }

    public Map<Long, String> urlsFor(List<ProductVariant> rows) {
        Map<Long, String> result = new HashMap<>();
        if (presigner == null || rows.isEmpty()) return result;
        List<Long> productIds = rows.stream().map(v -> v.getProduct().getId()).distinct().toList();
        String placeholders = String.join(",", java.util.Collections.nCopies(productIds.size(), "?"));
        Map<PhotoKey, String> keys = new HashMap<>();
        jdbc.query("select product_id,colour_id,object_key from article_photo where product_id in (" + placeholders + ")",
                (org.springframework.jdbc.core.RowCallbackHandler) rs -> {
                    keys.put(new PhotoKey(rs.getLong(1), rs.getLong(2)), rs.getString(3));
                }, productIds.toArray());
        Map<PhotoKey, String> urls = new HashMap<>();
        for (ProductVariant row : rows) {
            PhotoKey key = new PhotoKey(row.getProduct().getId(), row.getColour().getId());
            if (keys.containsKey(key)) result.put(row.getId(), urls.computeIfAbsent(key, k -> signedUrl(keys.get(k))));
        }
        return result;
    }

    private String keyFor(ProductVariant variant) {
        List<String> keys = jdbc.query("select object_key from article_photo where product_id=? and colour_id=?",
                (rs, n) -> rs.getString(1), variant.getProduct().getId(), variant.getColour().getId());
        return keys.isEmpty() ? null : keys.get(0);
    }

    private String signedUrl(String key) {
        return presigner.presignGetObject(GetObjectPresignRequest.builder().signatureDuration(Duration.ofHours(1))
                .getObjectRequest(GetObjectRequest.builder().bucket(bucket).key(key).build()).build()).url().toString();
    }

    private void requireStorage() {
        if (s3 == null) throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "PHOTO_STORAGE_NOT_CONFIGURED",
                "Photo storage is not configured on the server.");
    }

    private void enqueueCleanup(String key) {
        jdbc.update("insert into article_photo_cleanup(object_key) values(?) on conflict do nothing", key);
    }

    @Scheduled(initialDelay = 120000, fixedDelay = 3600000)
    public void cleanOldObjects() {
        if (s3 == null) return;
        List<String> keys = jdbc.query("select object_key from article_photo_cleanup where created_at < now() - interval '1 day' limit 100",
                (rs, n) -> rs.getString(1));
        for (String key : keys) {
            try {
                s3.deleteObject(DeleteObjectRequest.builder().bucket(bucket).key(key).build());
                jdbc.update("delete from article_photo_cleanup where object_key=?", key);
            } catch (RuntimeException ignored) {
                // Retain the queue entry for the next run.
            }
        }
    }

    // Once every size of a colour has been archived for a month, reclaim its image.
    // Sales and stock rows retain their text snapshots and immutable article code.
    @Scheduled(initialDelay = 180000, fixedDelay = 3600000)
    @Transactional
    public void pruneArchivedPhotos() {
        List<String> keys = jdbc.query("""
                select ap.object_key from article_photo ap
                where exists (select 1 from product_variant v where v.product_id=ap.product_id and v.colour_id=ap.colour_id)
                  and not exists (select 1 from product_variant v where v.product_id=ap.product_id and v.colour_id=ap.colour_id
                                  and (v.status <> 'ARCHIVED' or v.archived_at > now() - interval '30 days'))
                limit 100
                """, (rs, n) -> rs.getString(1));
        for (String key : keys) {
            jdbc.update("delete from article_photo where object_key=?", key);
            enqueueCleanup(key);
        }
    }

    byte[] normalize(MultipartFile file) {
        try {
            try (var source = file.getInputStream(); ImageInputStream input = ImageIO.createImageInputStream(source)) {
                if (input == null) throw ApiException.badRequest("PHOTO_FORMAT", "Choose a JPEG or PNG image.");
                var readers = ImageIO.getImageReaders(input);
                if (!readers.hasNext()) throw ApiException.badRequest("PHOTO_FORMAT", "Choose a JPEG or PNG image.");
                ImageReader reader = readers.next();
                try {
                    reader.setInput(input);
                    String format = reader.getFormatName().toLowerCase();
                    if (!format.equals("jpeg") && !format.equals("jpg") && !format.equals("png"))
                        throw ApiException.badRequest("PHOTO_FORMAT", "Choose a JPEG or PNG image.");
                    int width = reader.getWidth(0), height = reader.getHeight(0);
                    if (width < 1 || height < 1 || (long) width * height > 24_000_000)
                        throw ApiException.badRequest("PHOTO_DIMENSIONS", "Image dimensions are too large.");
                    double scale = Math.min(1.0, 1400.0 / Math.max(width, height));
                    int sample = Math.max(1, (int) Math.ceil(Math.max(width, height) / 1400.0));
                    var readParam = reader.getDefaultReadParam();
                    readParam.setSourceSubsampling(sample, sample, 0, 0);
                    BufferedImage original = reader.read(0, readParam);
                    BufferedImage resized = new BufferedImage((int) Math.max(1, Math.round(width * scale)),
                            (int) Math.max(1, Math.round(height * scale)), BufferedImage.TYPE_INT_RGB);
                    Graphics2D graphics = resized.createGraphics();
                    graphics.setColor(Color.WHITE);
                    graphics.fillRect(0, 0, resized.getWidth(), resized.getHeight());
                    graphics.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
                    graphics.drawImage(original, 0, 0, resized.getWidth(), resized.getHeight(), null);
                    graphics.dispose();
                    original.flush();
                    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                    ImageWriter writer = ImageIO.getImageWritersByFormatName("jpeg").next();
                    try (ImageOutputStream output = ImageIO.createImageOutputStream(bytes)) {
                        writer.setOutput(output);
                        ImageWriteParam params = writer.getDefaultWriteParam();
                        params.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
                        params.setCompressionQuality(0.78f);
                        writer.write(null, new javax.imageio.IIOImage(resized, null, null), params);
                    } finally { writer.dispose(); resized.flush(); }
                    return bytes.toByteArray();
                } finally { reader.dispose(); }
            }
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            throw ApiException.badRequest("PHOTO_FORMAT", "Could not read this image. Choose a JPEG or PNG.");
        }
    }
}
