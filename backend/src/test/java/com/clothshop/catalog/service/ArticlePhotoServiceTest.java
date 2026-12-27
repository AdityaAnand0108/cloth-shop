package com.clothshop.catalog.service;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockMultipartFile;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;

import static org.assertj.core.api.Assertions.assertThat;

class ArticlePhotoServiceTest {
    @Test
    void repeatedlyNormalizesLargePhonePhotos() throws Exception {
        BufferedImage original = new BufferedImage(4000, 3000, BufferedImage.TYPE_3BYTE_BGR);
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        ImageIO.write(original, "jpeg", bytes);
        original.flush();
        var file = new MockMultipartFile("file", "phone.jpg", "image/jpeg", bytes.toByteArray());
        var service = new ArticlePhotoService(null, null, "article-photos", "", "", "", "");
        for (int i = 0; i < 10; i++) {
            var normalized = ImageIO.read(new ByteArrayInputStream(service.normalize(file)));
            assertThat(normalized.getWidth()).isEqualTo(1200);
            assertThat(normalized.getHeight()).isEqualTo(900);
            normalized.flush();
            var thumbnail = ImageIO.read(new ByteArrayInputStream(service.normalize(file, 160)));
            assertThat(thumbnail.getWidth()).isEqualTo(160);
            assertThat(thumbnail.getHeight()).isEqualTo(120);
            thumbnail.flush();
        }
    }
}
