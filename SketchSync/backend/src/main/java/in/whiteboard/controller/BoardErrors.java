package in.whiteboard.controller;

import jakarta.servlet.http.HttpServletRequest;
import java.util.Map;
import org.springframework.http.*;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.web.bind.annotation.*;

@ControllerAdvice
public class BoardErrors {
    @ExceptionHandler(AccessDeniedException.class)
    public ResponseEntity<?> denied(HttpServletRequest request) {
        String message = "Board unavailable or insufficient permissions.";
        var response = ResponseEntity.status(HttpStatus.FORBIDDEN);
        if (request.getRequestURI().startsWith(request.getContextPath() + "/api/"))
            return response.contentType(MediaType.APPLICATION_JSON).body(Map.of("error", message));
        return response.contentType(MediaType.TEXT_PLAIN).body(message);
    }
}
