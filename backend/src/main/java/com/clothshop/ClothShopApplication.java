package com.clothshop;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;

@SpringBootApplication
@EnableScheduling
public class ClothShopApplication {
    public static void main(String[] args) {
        SpringApplication.run(ClothShopApplication.class, args);
    }
}
