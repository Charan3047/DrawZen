package in.whiteboard.controller;

import in.whiteboard.service.ExplainerService;
import in.whiteboard.service.ExplainerService.DiagramLink;
import in.whiteboard.service.ExplainerService.DrawingCommand;
import in.whiteboard.service.ExplainerService.TopicResult;
import in.whiteboard.service.ExplainerService.TopicDiagram;
import java.security.Principal;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class AiExplainerControllerTest {
    @Test
    void writeEndpointReturnsValidatedLessonShape() throws Exception {
        var explainer = mock(ExplainerService.class);
        when(explainer.writeTopic(org.mockito.ArgumentMatchers.eq("board-id"),
                org.mockito.ArgumentMatchers.eq("user-id"), org.mockito.ArgumentMatchers.any()))
                .thenReturn(new TopicResult("lesson", "Plants make sugar using light.",
                        List.of("Light provides energy", "Leaves make sugar"),
                        new TopicDiagram("flow", List.of("Sunlight", "Leaf", "Sugar"),
                                List.of(new DiagramLink(0, 1, "captured by"))),
                        List.of()));
        var mvc = MockMvcBuilders.standaloneSetup(new AiExplainerController(explainer)).build();
        Principal principal = () -> "user-id";

        mvc.perform(post("/api/boards/{id}/write", "board-id")
                        .principal(principal)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"topic\":\"Photosynthesis\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.intent").value("lesson"))
                .andExpect(jsonPath("$.explanation").value("Plants make sugar using light."))
                .andExpect(jsonPath("$.keyPoints[0]").value("Light provides energy"))
                .andExpect(jsonPath("$.diagram.layout").value("flow"))
                .andExpect(jsonPath("$.diagram.nodes[2]").value("Sugar"))
                .andExpect(jsonPath("$.diagram.links[0].to").value(1));

        verify(explainer).writeTopic(org.mockito.ArgumentMatchers.eq("board-id"),
                org.mockito.ArgumentMatchers.eq("user-id"), org.mockito.ArgumentMatchers.any());
    }

    @Test
    void writeEndpointReturnsDrawableCommandsInsteadOfHowToText() throws Exception {
        var explainer = mock(ExplainerService.class);
        when(explainer.writeTopic(org.mockito.ArgumentMatchers.eq("board-id"),
                org.mockito.ArgumentMatchers.eq("user-id"), org.mockito.ArgumentMatchers.any()))
                .thenReturn(new TopicResult("drawing", "I will draw a circle with a 2 cm radius.",
                        List.of(), null,
                        List.of(new DrawingCommand("circle", 0.5, 0.5, 2.0, null, null,
                                List.of(), false, ""))));
        var mvc = MockMvcBuilders.standaloneSetup(new AiExplainerController(explainer)).build();
        Principal principal = () -> "user-id";

        mvc.perform(post("/api/boards/{id}/write", "board-id")
                        .principal(principal)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"topic\":\"draw a circle with radius 2cm\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.intent").value("drawing"))
                .andExpect(jsonPath("$.drawings[0].type").value("circle"))
                .andExpect(jsonPath("$.drawings[0].radiusCm").value(2.0));
    }
}
