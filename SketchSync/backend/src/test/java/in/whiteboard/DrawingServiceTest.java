package in.whiteboard;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import in.whiteboard.service.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@ActiveProfiles("test")
@Transactional
class DrawingServiceTest {
    @Autowired AccountService accounts;
    @Autowired BoardService boards;
    @Autowired DrawingService drawings;
    @Autowired ObjectMapper json;

    @Test
    void savesOnceAndChecksRevisionAndAccess() throws Exception {
        String owner = accounts.register("save_owner", "Owner", "Password 42");
        String other = accounts.register("save_other", "Other", "Password 42");
        String id = boards.create(owner, "Sketch", "#fefefe");
        var request = (ObjectNode) json.readTree("""
                {"base":0,"requestId":"save-1","background":"#abcdef","objects":[
                  {"type":"pen","id":"line1","width":3,"opacity":1,"color":"#123456",
                   "points":[{"x":4,"y":8}]}]}
                """);
        assertEquals(1, drawings.replace(id, owner, request).revision());
        assertTrue(drawings.replace(id, owner, request).duplicate());
        assertEquals(request.get("objects"), json.readTree(boards.open(id, owner).getDrawing()));
        assertEquals("#abcdef", boards.open(id, owner).getBackground());
        request.put("requestId", "save-2");
        assertEquals(409, assertThrows(ResponseStatusException.class,
                () -> drawings.replace(id, owner, request)).getStatusCode().value());
        request.put("base", 1);
        assertThrows(AccessDeniedException.class, () -> drawings.replace(id, other, request));
        assertEquals(2, drawings.replace(id, owner, request).revision());
        request.put("base", 2).put("requestId", "save-3").withArray("objects").addObject();
        assertThrows(IllegalArgumentException.class, () -> drawings.replace(id, owner, request));
        assertEquals(2, boards.open(id, owner).getRevision());
    }
}
