# ---- Build stage ----
FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /app

# Copy backend and frontend side-by-side (pom.xml copies ../frontend resources)
COPY backend/pom.xml ./backend/pom.xml
COPY backend/src ./backend/src
COPY frontend/src ./frontend/src

RUN mvn -f ./backend/pom.xml -DskipTests package

# ---- Runtime stage ----
FROM eclipse-temurin:21-jre
WORKDIR /opt/whiteboard

RUN useradd --system --uid 10001 --no-create-home whiteboard
COPY --from=build /app/backend/target/whiteboard.jar ./whiteboard.jar

USER 10001:10001
ENV BIND_ADDRESS=0.0.0.0
EXPOSE 8080

CMD ["java", "-jar", "whiteboard.jar"]
