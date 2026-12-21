package in.whiteboard.service;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.*;

final class Check {
  static String uuid() {
    return UUID.randomUUID().toString();
  }

  static void require(boolean ok, String reason) {
    if (!ok) throw new IllegalArgumentException(reason);
  }

  static String text(JsonNode n, String k, int max) {
    var value = n.path(k);
    String s = value.asText("").strip();
    require(value.isTextual() && !s.isEmpty() && s.length() <= max, "Invalid " + k + ".");
    return s;
  }

  static String color(JsonNode n, String k) {
    var v = text(n, k, 7);
    require(v.matches("#[0-9a-fA-F]{6}") && v.equals(n.get(k).asText()), "Invalid colour.");
    return v;
  }

  static void num(JsonNode o, String k, double min, double max) {
    var v = o.path(k);
    require(v.isNumber() && v.asDouble() >= min && v.asDouble() <= max, "Invalid " + k + ".");
  }

  static void point(JsonNode p) {
    num(p, "x", -100000, 100000);
    num(p, "y", -100000, 100000);
    if (p.has("pressure")) num(p, "pressure", 0, 1);
  }

  static void drawing(JsonNode array) {
    require(array.isArray() && array.size() <= 10000, "Use at most 10,000 objects.");
    Set<String> ids = new HashSet<>();
    for (var o : array) {
      object(o);
      require(ids.add(o.get("id").asText()), "Duplicate object.");
    }
  }

  static void object(JsonNode o) {
    require(text(o, "id", 80).matches("[A-Za-z0-9_-]+"), "Invalid object ID.");
    color(o, "color");
    num(o, "opacity", 0, 1);
    num(o, "width", 1, 128);
    if (o.hasNonNull("fill")) color(o, "fill");
    for (String k : List.of("rotation", "ox", "oy")) if (o.has(k)) num(o, k, -100000, 100000);
    if (o.has("fontSize")) num(o, "fontSize", 1, 250);
    String type = text(o, "type", 16);
    require(type.equals(o.get("type").asText()), "Invalid tool.");
    if (Set.of("pen", "highlighter", "arrow", "line").contains(type)) {
      JsonNode pts = o.path("points");
      require(pts.isArray() && !pts.isEmpty() && pts.size() <= 100000, "Invalid points.");
      pts.forEach(Check::point);
      return;
    }
    require(!o.has("points"), "Invalid shape.");
    point(o);
    num(o, "w", 0, 100000);
    num(o, "h", 0, 100000);
    switch (type) {
      case "image" -> {
        String data = text(o, "src", 950000);
        String prefix = "data:image/png;base64,";
        require(data.equals(o.get("src").asText()) && data.startsWith(prefix + "iVBORw0KGgo"), "Invalid board image.");
        byte[] bytes = Base64.getDecoder().decode(data.substring(prefix.length()));
        require(bytes.length >= 33, "Invalid PNG.");
        var header = java.nio.ByteBuffer.wrap(bytes);
        int w = header.getInt(16), h = header.getInt(20);
        require(header.getInt(8) == 13 && header.getInt(12) == 0x49484452
            && w > 0 && w <= 1024 && h > 0 && h <= 1024, "Invalid PNG dimensions.");
      }
      case "art" ->
          require(
              Set.of(
                      "rocket",
                      "accent",
                      "sparkle",
                      "glint",
                      "topLeft",
                      "topRight",
                      "bottomLeft",
                      "bottomRight",
                      "heart",
                      "underline")
                  .contains(o.path("kind").asText()),
              "Unknown artwork.");
      case "text", "note" -> {
        text(o, "text", 2000);
        num(o, "w", 1, 4000);
        num(o, "h", 1, 4000);
      }
      case "rectangle", "ellipse" -> {}
      default -> throw new IllegalArgumentException("Unsupported drawing tool.");
    }
  }
}
