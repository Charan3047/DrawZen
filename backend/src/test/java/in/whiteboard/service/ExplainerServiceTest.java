package in.whiteboard.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import in.whiteboard.entity.Board;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;
import org.springframework.web.server.ResponseStatusException;

import static org.junit.jupiter.api.Assertions.*;
import static org.hamcrest.Matchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

class ExplainerServiceTest {
    private static final String BOARD_ID = "board-id";

    private BoardService boards;
    private MockRestServiceServer server;
    private ExplainerService explainer;
    private ObjectMapper json;

    private String providerResponse(String content) throws Exception {
        return json.writeValueAsString(Map.of(
                "choices", List.of(Map.of("message", Map.of("content", content)))));
    }

    private String explainResponse(String body) throws Exception {
        Board board = new Board("Test");
        board.replaceDrawing("[]", "#ffffff");
        when(boards.open(BOARD_ID, "user-id")).thenReturn(board);
        server.expect(requestTo("https://openrouter.ai/api/v1/chat/completions"))
                .andExpect(jsonPath("$.reasoning.effort").value("minimal"))
                .andExpect(jsonPath("$.max_tokens").value(2048))
                .andRespond(withSuccess(body, org.springframework.http.MediaType.APPLICATION_JSON));
        return explainer.explain(BOARD_ID, "user-id", json.createObjectNode().put("scope", "board")).explanation();
    }

    @Test
    void readsOnlyFinalTextParts() throws Exception {
        assertEquals("Two steps", explainResponse("""
                {"choices":[{"message":{"content":[{"type":"text","text":"Two "},
                {"type":"reasoning","text":"private"},{"type":"text","text":"steps"}]}}]}
                """));
    }

    @Test
    void identifiesTokenExhaustion() {
        var error = assertThrows(ResponseStatusException.class, () -> explainResponse("""
                {"choices":[{"finish_reason":"length","message":{"content":null,"reasoning":"private"}}]}
                """));
        assertTrue(error.getReason().contains("token limit"));
    }

    @Test
    void neverReturnsReasoningAsAnAnswer() {
        var error = assertThrows(ResponseStatusException.class, () -> explainResponse("""
                {"choices":[{"message":{"content":"","reasoning":"private"}}]}
                """));
        assertTrue(error.getReason().contains("no final answer"));
    }

    @Test
    void explainsUpstreamErrorsWithoutEchoingPrivateMessages() {
        var error = assertThrows(ResponseStatusException.class, () -> explainResponse("""
                {"error":{"code":402,"message":"private"}}
                """));
        assertTrue(error.getReason().contains("credits"));
        assertFalse(error.getReason().contains("private"));
    }

    @BeforeEach
    void setUp() {
        boards = mock(BoardService.class);
        json = new ObjectMapper();
        RestClient.Builder builder = RestClient.builder().baseUrl("https://openrouter.ai/api/v1");
        server = MockRestServiceServer.bindTo(builder).build();
        explainer = new ExplainerService(boards, builder.build(), json, "test-key", "test/model", "test/vision-model");
    }

    @Test
    void sendsOnlySelectedServerObjectsWithoutImageData() throws Exception {
        Board board = new Board("Sprint plan");
        board.replaceDrawing("""
                [
                  {"id":"selected","type":"text","text":"Plan: draw safely","color":"#000000","width":2,"opacity":1,"x":1,"y":2,"w":100,"h":40},
                  {"id":"image","type":"image","src":"data:image/png;base64,PRIVATE_IMAGE_BYTES","color":"#000000","width":2,"opacity":1,"x":3,"y":4,"w":20,"h":20}
                ]
                """, "#ffffff");
        when(boards.open(BOARD_ID, "user-id")).thenReturn(board);
        server.expect(requestTo("https://openrouter.ai/api/v1/chat/completions"))
                .andExpect(content().string(allOf(
                        containsString("Plan: draw safely"),
                        containsString("imageContent"),
                        not(containsString("PRIVATE_IMAGE_BYTES")))))
                .andExpect(header("Authorization", equalTo("Bearer test-key")))
                .andRespond(withSuccess("""
                        {"choices":[{"message":{"content":"The selected note describes the plan."}}]}
                        """, org.springframework.http.MediaType.APPLICATION_JSON));

        var result = explainer.explain(BOARD_ID, "user-id", json.readTree("""
                {"scope":"selection","objectIds":["selected","image"],"question":"What does this note say?"}
                """));

        assertEquals("The selected note describes the plan.", result.explanation());
        var limited = assertThrows(ResponseStatusException.class, () -> explainer.explain(
                BOARD_ID, "user-id", json.readTree("""
                        {"scope":"selection","objectIds":["selected"]}
                        """)));
        assertEquals(429, limited.getStatusCode().value());
        server.verify();
        verify(boards, times(2)).open(BOARD_ID, "user-id");
    }

    @Test
    void explainsBoardContentWithoutSendingRawStrokePoints() throws Exception {
        Board board = new Board("Process map");
        board.replaceDrawing("""
                [
                  {"id":"label","type":"text","text":"Collect samples","x":10,"y":20,"w":100,"h":30},
                  {"id":"stroke","type":"pen","points":[{"x":98765,"y":43210},{"x":98770,"y":43215}]}
                ]
                """, "#ffffff");
        when(boards.open(BOARD_ID, "user-id")).thenReturn(board);
        server.expect(requestTo("https://openrouter.ai/api/v1/chat/completions"))
                .andExpect(content().string(allOf(
                        containsString("Collect samples"),
                        containsString("Do not narrate individual strokes"),
                        not(containsString("98765")),
                        not(containsString("\"points\"")))))
                .andRespond(withSuccess("""
                        {"choices":[{"message":{"content":"The board is about collecting samples."}}]}
                        """, org.springframework.http.MediaType.APPLICATION_JSON));

        var result = explainer.explain(BOARD_ID, "user-id", json.readTree("""
                {"scope":"board","objectIds":[]}
                """));

        assertEquals("The board is about collecting samples.", result.explanation());
        server.verify();
    }

    @Test
    void sendsBoardImageToVisionModel() throws Exception {
        Board board = new Board("Handwritten notes");
        board.replaceDrawing("[]", "#ffffff");
        when(boards.open(BOARD_ID, "user-id")).thenReturn(board);
        server.expect(requestTo("https://openrouter.ai/api/v1/chat/completions"))
                .andExpect(content().string(allOf(
                        containsString("test/vision-model"),
                        containsString("image_url"),
                        containsString("data:image/jpeg;base64,/9j/4AAQ"))))
                .andRespond(withSuccess("""
                        {"choices":[{"message":{"content":"The board shows handwritten notes."}}]}
                        """, org.springframework.http.MediaType.APPLICATION_JSON));

        var result = explainer.explain(BOARD_ID, "user-id", json.readTree("""
                {"scope":"board","objectIds":[],"boardImage":"data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2Q=="}
                """));

        assertEquals("The board shows handwritten notes.", result.explanation());
        server.verify();
    }

    @Test
    void rejectsNonInlineBoardImages() throws Exception {
        when(boards.open(BOARD_ID, "user-id")).thenReturn(new Board("Sketch"));

        assertThrows(IllegalArgumentException.class, () -> explainer.explain(
                BOARD_ID, "user-id", json.readTree("""
                        {"scope":"board","objectIds":[],"boardImage":"https://example.com/image.jpg"}
                        """)));
        server.verify();
    }

    @Test
    void writesTopicExplanationWithoutSendingBoardImage() throws Exception {
        when(boards.open(BOARD_ID, "user-id")).thenReturn(new Board("Sketch"));
        server.expect(requestTo("https://openrouter.ai/api/v1/chat/completions"))
                .andExpect(content().string(allOf(
                        containsString("\"model\":\"test/model\""),
                        containsString("Photosynthesis"),
                        containsString("First classify what the user wants"),
                        containsString("flow"),
                        not(containsString("image_url")))))
                .andRespond(withSuccess(providerResponse("""
                        {"intent":"lesson","explanation":"Plants use sunlight to turn water and carbon dioxide into sugar and oxygen.",
                         "keyPoints":["Light provides energy","Leaves make sugar"],
                         "diagram":{"layout":"flow","nodes":["Sunlight","Leaf","Sugar"],
                         "links":[{"from":0,"to":1,"label":"captured by"},{"from":1,"to":2,"label":"produces"}]}}
                        """), org.springframework.http.MediaType.APPLICATION_JSON));

        var result = explainer.writeTopic(BOARD_ID, "user-id", json.readTree("""
                {"topic":"Photosynthesis"}
                """));

        assertEquals("Plants use sunlight to turn water and carbon dioxide into sugar and oxygen.",
                result.explanation());
        assertEquals("lesson", result.intent());
        assertEquals(2, result.keyPoints().size());
        assertEquals("flow", result.diagram().layout());
        assertEquals(List.of("Sunlight", "Leaf", "Sugar"), result.diagram().nodes());
        assertEquals(2, result.diagram().links().size());
        verify(boards).open(BOARD_ID, "user-id");
        server.verify();
    }

    @Test
    void rejectsInvalidDiagramReturnedByProvider() throws Exception {
        when(boards.open(BOARD_ID, "user-id")).thenReturn(new Board("Sketch"));
        server.expect(requestTo("https://openrouter.ai/api/v1/chat/completions"))
                .andRespond(withSuccess(providerResponse("""
                        {"intent":"lesson","explanation":"A concise explanation.","keyPoints":["First","Second"],
                         "diagram":{"layout":"flow","nodes":["A","B","C"],"links":[{"from":0,"to":9}]}}
                        """), org.springframework.http.MediaType.APPLICATION_JSON));

        var invalid = assertThrows(ResponseStatusException.class, () -> explainer.writeTopic(
                BOARD_ID, "user-id", json.readTree("""
                        {"topic":"Photosynthesis"}
                        """)));

        assertEquals(502, invalid.getStatusCode().value());
        server.verify();
    }

    @Test
    void rejectsOversizedDiagramReturnedByProvider() throws Exception {
        when(boards.open(BOARD_ID, "user-id")).thenReturn(new Board("Sketch"));
        server.expect(requestTo("https://openrouter.ai/api/v1/chat/completions"))
                .andRespond(withSuccess(providerResponse("""
                        {"intent":"lesson","explanation":"A concise explanation.","keyPoints":["First","Second"],
                         "diagram":{"layout":"flow","nodes":["A","B","C","D","E","F"],
                         "links":[{"from":0,"to":1},{"from":1,"to":2}]}}
                        """), org.springframework.http.MediaType.APPLICATION_JSON));

        var invalid = assertThrows(ResponseStatusException.class, () -> explainer.writeTopic(
                BOARD_ID, "user-id", json.readTree("""
                        {"topic":"Photosynthesis"}
                        """)));

        assertEquals(502, invalid.getStatusCode().value());
        server.verify();
    }

    @Test
    void convertsDrawingPromptIntoBoundedNativeShapeCommand() throws Exception {
        when(boards.open(BOARD_ID, "user-id")).thenReturn(new Board("Sketch"));
        server.expect(requestTo("https://openrouter.ai/api/v1/chat/completions"))
                .andExpect(content().string(containsString("draw a circle on whiteboard with radius of 2cm")))
                .andRespond(withSuccess(providerResponse("""
                        {"intent":"drawing","explanation":"I will draw a circle with a 2 cm radius.",
                         "drawings":[{"type":"circle","centerX":0.5,"centerY":0.5,"radiusCm":2,
                         "widthCm":null,"heightCm":null,"points":[],"closed":false,"label":""}]}
                        """), org.springframework.http.MediaType.APPLICATION_JSON));

        var result = explainer.writeTopic(BOARD_ID, "user-id", json.readTree("""
                {"topic":"draw a circle on whiteboard with radius of 2cm"}
                """));

        assertEquals("drawing", result.intent());
        assertEquals("I will draw a circle with a 2 cm radius.", result.explanation());
        assertEquals("circle", result.drawings().get(0).type());
        assertEquals(2.0, result.drawings().get(0).radiusCm());
        assertTrue(result.keyPoints().isEmpty());
        assertNull(result.diagram());
        server.verify();
    }

    @Test
    void rejectsUnsupportedOrOversizedDrawingCommands() throws Exception {
        when(boards.open(BOARD_ID, "user-id")).thenReturn(new Board("Sketch"));
        server.expect(requestTo("https://openrouter.ai/api/v1/chat/completions"))
                .andRespond(withSuccess(providerResponse("""
                        {"intent":"drawing","explanation":"I will draw it.",
                         "drawings":[{"type":"circle","centerX":0.5,"centerY":0.5,"radiusCm":200}]}
                        """), org.springframework.http.MediaType.APPLICATION_JSON));

        var invalid = assertThrows(ResponseStatusException.class, () -> explainer.writeTopic(
                BOARD_ID, "user-id", json.readTree("""
                        {"topic":"Draw a giant circle"}
                        """)));

        assertEquals(502, invalid.getStatusCode().value());
        server.verify();
    }

    @Test
    void rejectsBlankTopicWithoutCallingProvider() throws Exception {
        when(boards.open(BOARD_ID, "user-id")).thenReturn(new Board("Sketch"));

        assertThrows(IllegalArgumentException.class, () -> explainer.writeTopic(
                BOARD_ID, "user-id", json.readTree("""
                        {"topic":"   "}
                        """)));
        server.verify();
    }

    @Test
    void rejectsStaleSelectionWithoutCallingProvider() throws Exception {
        Board board = new Board("Sprint plan");
        board.replaceDrawing("[]", "#ffffff");
        when(boards.open(BOARD_ID, "user-id")).thenReturn(board);

        assertThrows(IllegalArgumentException.class, () -> explainer.explain(
                BOARD_ID, "user-id", json.readTree("""
                        {"scope":"selection","objectIds":["missing"]}
                        """)));
        server.verify();
    }

    @Test
    void requiresBoardMembershipBeforeProviderCall() throws Exception {
        doThrow(new org.springframework.security.access.AccessDeniedException("denied"))
                .when(boards).open(BOARD_ID, "user-id");

        assertThrows(AccessDeniedException.class, () -> explainer.explain(
                BOARD_ID, "user-id", json.readTree("""
                        {"scope":"board","objectIds":[]}
                        """)));
        verify(boards).open(BOARD_ID, "user-id");
        server.verify();
    }

    @Test
    void reportsMissingApiKeyWithoutCallingProvider() throws Exception {
        when(boards.open(BOARD_ID, "user-id")).thenReturn(new Board("Sprint plan"));
        explainer = new ExplainerService(boards, RestClient.create("https://openrouter.ai/api/v1"),
                json, "", "test/model", "test/vision-model");

        var unavailable = assertThrows(ResponseStatusException.class, () -> explainer.explain(
                BOARD_ID, "user-id", json.readTree("""
                        {"scope":"board","objectIds":[]}
                        """)));

        assertEquals(503, unavailable.getStatusCode().value());
        server.verify();
    }
}
