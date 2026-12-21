package in.whiteboard.controller;

import com.fasterxml.jackson.databind.JsonNode;
import in.whiteboard.service.*;
import jakarta.servlet.http.HttpSession;
import java.security.Principal;
import java.util.*;
import org.springframework.http.*;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import org.springframework.web.servlet.mvc.support.RedirectAttributes;

@Controller
public class CollaborationController {
    private final SharingService sharing;
    private final DrawingService drawing;
    private final LiveRooms rooms;
    private final AccountService accounts;

    public CollaborationController(SharingService sharing,DrawingService drawing,LiveRooms rooms,AccountService accounts) {
        this.sharing=sharing;this.drawing=drawing;this.rooms=rooms;this.accounts=accounts;
    }

    @GetMapping("/invite/{token}")
    String invite(@PathVariable String token,Model model) {
        model.addAttribute("token",token);
        return "invite";
    }
    @PostMapping("/invite")
    String redeem(@RequestParam String token,Principal user,RedirectAttributes flash) {
        try { return "redirect:/boards/"+sharing.redeem(token,user.getName()); }
        catch(IllegalArgumentException ex) { flash.addFlashAttribute("notice",ex.getMessage()); return "redirect:/dashboard"; }
    }
    @GetMapping("/api/boards/{id}/members") @ResponseBody
    List<SharingService.Participant> members(@PathVariable String id,Principal p) {return sharing.list(id,p.getName());}
    @PostMapping("/api/boards/{id}/members") @ResponseBody
    void manage(@PathVariable String id,@RequestParam String username,@RequestParam String role,Principal p) {
        sharing.manage(id,p.getName(),username,role);
    }
    @PostMapping("/api/boards/{id}/links") @ResponseBody
    Map<String,String> issue(@PathVariable String id,@RequestParam String role,@RequestParam(defaultValue="false") boolean group,Principal p) {
        return Map.of("token",sharing.issue(id,p.getName(),role,group));
    }
    @DeleteMapping("/api/boards/{id}/links") @ResponseBody
    void cancel(@PathVariable String id,Principal p) {sharing.cancel(id,p.getName());}

    @GetMapping("/api/boards/{id}/snapshot") @ResponseBody
    RoomReader.Snapshot snapshot(@PathVariable String id, Principal p) {
        return rooms.snapshot(id,p.getName());
    }

    @GetMapping(value="/api/boards/{id}/events",produces=MediaType.TEXT_EVENT_STREAM_VALUE)
    SseEmitter events(@PathVariable String id,@RequestParam String tab,Principal p,HttpSession session,
                      jakarta.servlet.http.HttpServletResponse response) {
        // Prevent reverse proxies (Render/nginx/Cloudflare) from buffering SSE frames.
        response.setHeader("X-Accel-Buffering","no");
        response.setHeader("Cache-Control","no-cache, no-transform");
        return rooms.connect(id,accounts.profile(p.getName()),tab,session);
    }
    @PostMapping("/api/boards/{id}/cursor") @ResponseBody
    void cursor(@PathVariable String id,@RequestParam String tab,@RequestParam double x,@RequestParam double y,Principal p) {
        rooms.cursor(id,p.getName(),tab,x,y);
    }
    @PostMapping("/api/boards/{id}/ops/{type}") @ResponseBody
    DrawingService.Result op(@PathVariable String id,@PathVariable String type,@RequestBody JsonNode body,Principal p) {
        return drawing.apply(id,p.getName(),type,body);
    }
    @GetMapping("/api/boards/{id}/versions") @ResponseBody
    List<DrawingService.Version> versions(@PathVariable String id,Principal p) {return drawing.versions(id,p.getName());}
    @PostMapping("/api/boards/{id}/versions") @ResponseBody
    void checkpoint(@PathVariable String id,Principal p) {drawing.checkpoint(id,p.getName());}

    @ExceptionHandler(IllegalArgumentException.class) @ResponseBody
    ResponseEntity<?> invalid(IllegalArgumentException ex) {
        return ResponseEntity.badRequest().body(Map.of("error",ex.getMessage()));
    }
}
