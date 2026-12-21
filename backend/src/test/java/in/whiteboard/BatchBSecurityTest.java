package in.whiteboard;

import in.whiteboard.repository.AccountRepository;
import in.whiteboard.service.*;
import jakarta.persistence.EntityManager;
import java.security.Principal;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.*;
import org.springframework.context.annotation.Import;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.Authentication;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.*;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Transactional
@Import(BatchBSecurityTest.Probe.class)
class BatchBSecurityTest {
    @Autowired MockMvc mvc;
    @Autowired AccountService accounts;
    @Autowired BoardService boards;
    @Autowired MembershipService access;
    @Autowired AccountRepository users;
    @Autowired EntityManager db;

    @Test void browserCachesOnlyStaticResources() throws Exception {
        String js = mvc.perform(get("/js/canvas.js")).andExpect(status().isOk())
                .andReturn().getResponse().getHeader("Cache-Control");
        assertNotNull(js);
        assertTrue(js.contains("max-age=600") && js.contains("private"), js);
        String login = mvc.perform(get("/login")).andExpect(status().isOk())
                .andReturn().getResponse().getHeader("Cache-Control");
        assertNotNull(login);
        assertTrue(login.contains("no-store"), login);
    }

    // Only compiled into the test classpath, while real board routes await Batch C.
    @TestComponent
    @RestController
    static class Probe {
        private final BoardService boards;

        Probe(BoardService boards) {
            this.boards = boards;
        }

        @GetMapping("/api/test/me")
        String me(Authentication user) {
            return (String) user.getPrincipal();
        }

        @PostMapping("/api/test/boards/{id}/delete")
        void deleteBoard(@PathVariable String id, Principal user) {
            boards.delete(id, user.getName());
        }
    }

    private static final String PASSWORD = "Sketch paper 42";

    private record Form(MockHttpSession session, String csrf) {}

    private Form form(MockHttpSession session) throws Exception {
        var request = get("/login");
        if (session != null) request.session(session);
        var result = mvc.perform(request).andExpect(status().isOk()).andReturn();
        var token = (CsrfToken) result.getRequest().getAttribute("_csrf");
        assertTrue(result.getResponse().getContentAsString().contains(token.getToken()));
        assertEquals(session != null, result.getResponse().getContentAsString().contains("Sign out"));
        return new Form((MockHttpSession) result.getRequest().getSession(), token.getToken());
    }

    private Form signIn(String username) throws Exception {
        var f = form(null);
        var result = mvc.perform(post("/login").session(f.session()).param("_csrf", f.csrf())
                        .param("username", username).param("password", PASSWORD))
                .andExpect(redirectedUrl("/dashboard")).andReturn();
        return form((MockHttpSession) result.getRequest().getSession(false));
    }

    @Test
    void anonymousPagesAndApis() throws Exception {
        mvc.perform(get("/dashboard")).andExpect(redirectedUrl("http://localhost/login"));
        mvc.perform(get("/api/test/me")).andExpect(status().isUnauthorized());
        mvc.perform(post("/register")).andExpect(status().isForbidden());
    }

    @Test
    void registerLoginAndLogout() throws Exception {
        var f = form(null);
        mvc.perform(post("/register").session(f.session()).param("_csrf", f.csrf())
                        .param("username", "Alice.B").param("name", "Alice").param("password", PASSWORD))
                .andExpect(redirectedUrl("/login?registered"));
        var account = users.findByUsername("alice.b").orElseThrow();
        assertTrue(account.getPasswordHash().startsWith("$2a$11$"));
        mvc.perform(post("/login").session(f.session()).param("_csrf", f.csrf())
                        .param("username", "alice.b").param("password", "incorrect"))
                .andExpect(redirectedUrl("/login?error"));
        var signed = signIn("ALICE.B");
        mvc.perform(get("/api/test/me").session(signed.session()))
                .andExpect(content().string(account.getId()));
        mvc.perform(post("/logout").session(signed.session())).andExpect(status().isForbidden());
        mvc.perform(post("/logout").session(signed.session()).param("_csrf", signed.csrf()))
                .andExpect(redirectedUrl("/login?logout"));
        assertTrue(signed.session().isInvalid());
    }

    @Test
    void membershipControlsReadEditAndDelete() throws Exception {
        String owner = accounts.register("b_owner", "Owner", PASSWORD);
        String reader = accounts.register("b_reader", "Reader", PASSWORD);
        String board = boards.create(owner, "Private");
        assertEquals(board, boards.list(owner).get(0).getId());
        assertTrue(boards.list(reader).isEmpty());
        assertThrows(AccessDeniedException.class, () -> boards.open(board, reader));

        db.createNativeQuery("insert into members (board_id,account_id,access_level) values (?1,?2,'viewer')")
                .setParameter(1, board).setParameter(2, reader).executeUpdate();
        assertEquals("Private", boards.open(board, reader).getTitle());
        assertThrows(AccessDeniedException.class, () -> access.requireEditor(board, reader));
        db.createNativeQuery("update members set access_level='editor' where board_id=?1 and account_id=?2")
                .setParameter(1, board).setParameter(2, reader).executeUpdate();
        db.clear();
        access.requireEditor(board, reader);
        var editor = signIn("b_reader");
        String path = "/api/test/boards/" + board + "/delete";
        mvc.perform(post(path).session(editor.session()).param("_csrf", editor.csrf()))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.error").isString());
        var creator = signIn("b_owner");
        mvc.perform(post(path).session(creator.session())).andExpect(status().isForbidden());
        mvc.perform(post(path).session(creator.session()).param("_csrf", creator.csrf()))
                .andExpect(status().isOk());
        db.flush();
        db.clear();
        assertTrue(boards.list(owner).isEmpty());
    }
}
