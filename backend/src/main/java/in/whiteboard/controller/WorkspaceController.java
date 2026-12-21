package in.whiteboard.controller;

import com.fasterxml.jackson.databind.JsonNode;
import in.whiteboard.service.*;
import java.security.Principal;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.support.RedirectAttributes;

@Controller
public class WorkspaceController {
    private final BoardService boards;
    private final AccountService accounts;
    private final LiveRooms rooms;
    private final DrawingService drawings;

    public WorkspaceController(BoardService boards, AccountService accounts,
                               LiveRooms rooms, DrawingService drawings) {
        this.boards = boards;
        this.accounts = accounts;
        this.rooms = rooms;
        this.drawings = drawings;
    }

    @GetMapping("/")
    String home() { return "redirect:/dashboard"; }

    @GetMapping("/dashboard")
    String dashboard(Principal user, Model model) {
        model.addAttribute("boards", boards.list(user.getName()));
        return "dashboard";
    }

    @PostMapping("/boards")
    String create(Principal user, @RequestParam String title, @RequestParam String background,
                  RedirectAttributes flash) {
        try {
            return "redirect:/boards/" + boards.create(user.getName(), title, background);
        } catch (IllegalArgumentException e) {
            flash.addFlashAttribute("notice", e.getMessage());
            flash.addFlashAttribute("title", title);
            return "redirect:/dashboard";
        }
    }

    @PostMapping("/boards/{id}/delete")
    String delete(@PathVariable String id, Principal user, RedirectAttributes flash) {
        boards.delete(id, user.getName());
        rooms.permissionsChanged(id);
        flash.addFlashAttribute("notice", "Board deleted.");
        return "redirect:/dashboard";
    }

    @GetMapping("/boards/{id}")
    String board(@PathVariable String id, Principal user, Model model) {
        var workspace = boards.workspace(id,user.getName());
        model.addAttribute("board", workspace.board());
        String role = workspace.role();
        model.addAttribute("editable", !"viewer".equals(role));
        model.addAttribute("owner","owner".equals(role));
        return "board";
    }

    @PostMapping("/api/boards/{id}/save")
    @ResponseBody
    ResponseEntity<?> save(@PathVariable String id, Principal user, @RequestBody JsonNode body) {
        try {
            return ResponseEntity.ok(drawings.replace(id, user.getName(), body));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        }
    }

    @GetMapping("/profile")
    String profile(Principal user, Model model) {
        model.addAttribute("account", accounts.profile(user.getName()));
        return "profile";
    }

    @PostMapping("/profile")
    String rename(Principal user, @RequestParam String name, RedirectAttributes flash) {
        try {
            accounts.rename(user.getName(), name);
            flash.addFlashAttribute("notice", "Display name saved.");
        } catch (IllegalArgumentException e) {
            flash.addFlashAttribute("notice", e.getMessage());
        }
        return "redirect:/profile";
    }
}
