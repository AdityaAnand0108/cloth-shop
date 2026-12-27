FROM maven:3.9.9-eclipse-temurin-21 AS build
WORKDIR /workspace
COPY pom.xml .
COPY render-maven-settings.xml .
COPY src ./src
RUN mvn -B -s render-maven-settings.xml -DskipTests package

FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /workspace/target/cloth-shop-backend-0.1.0.jar /app/app.jar
ENV JAVA_TOOL_OPTIONS="-Xms64m -Xmx224m -XX:+UseSerialGC -XX:MaxDirectMemorySize=32m -XX:ReservedCodeCacheSize=48m -Xss512k -Djava.awt.headless=true"
EXPOSE 8080
USER 10001
ENTRYPOINT ["java", "-jar", "/app/app.jar"]
