package in.whiteboard.service;

import in.whiteboard.entity.Account;
import jakarta.servlet.http.HttpSession;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

@Service
public class LiveRooms {
    record Cursor(double x,double y) {}
    public record Peer(String tab,String name,Cursor cursor) {}
    private static final class Client {
        String board,user,tab,name,role="";
        long revision=-1;
        volatile Cursor cursor;
        HttpSession session;
        SseEmitter stream=new SseEmitter(120000L);
    }
    private final ConcurrentHashMap<String,Client> clients=new ConcurrentHashMap<>();
    private final RoomReader reader;
    private final MembershipService access;
    public LiveRooms(RoomReader reader,MembershipService access) {this.reader=reader;this.access=access;}

    public SseEmitter connect(String board,Account account,String tab,HttpSession session) {
        UUID.fromString(tab);
        access.requireMember(board,account.getId());
        Client c=new Client();
        c.board=board;c.user=account.getId();c.name=account.getDisplayName();c.tab=tab;c.session=session;
        String key=board+"/"+c.user+"/"+tab;
        Runnable remove=()->clients.remove(key,c);
        c.stream.onCompletion(remove); c.stream.onTimeout(remove); c.stream.onError(e->remove.run());
        Client old=clients.put(key,c);
        if(old!=null) old.stream.complete();
        // Flush response headers immediately so EventSource connects without waiting for publish().
        try { c.stream.send(SseEmitter.event().comment("connected")); }
        catch(Exception failed) { clients.remove(key,c); c.stream.completeWithError(failed); }
        return c.stream;
    }
    public void cursor(String board,String user,String tab,double x,double y) {
        access.requireMember(board,user);
        Check.require(Double.isFinite(x) && Double.isFinite(y) && Math.abs(x)<=100000 && Math.abs(y)<=100000,"Invalid cursor.");
        Client c=clients.get(board+"/"+user+"/"+tab);
        if(c!=null) c.cursor=new Cursor(x,y);
    }

    // One publisher sends committed snapshots in revision order. Reconnection starts at -1.
    @Scheduled(fixedDelay=450)
    public void publish() {
        clients.forEach((key,c)->{
            try {
                c.session.getCreationTime();
                var snap=reader.read(c.board,c.user,c.revision,c.role);
                if(snap!=null) {
                    c.stream.send(SseEmitter.event().name("state").id(Long.toString(snap.revision())).data(snap));
                    c.revision=snap.revision(); c.role=snap.role();
                }
                var peers=clients.values().stream().filter(p->p.board.equals(c.board))
                        .map(p->new Peer(p.tab,p.name,p.cursor)).toList();
                c.stream.send(SseEmitter.event().name("presence").data(peers));
            } catch(AccessDeniedException | IllegalStateException denied) {
                try { c.stream.send(SseEmitter.event().name("revoked").data("Access changed")); }
                catch(Exception ignored) {}
                clients.remove(key,c); c.stream.complete();
            } catch(Exception failed) {
                clients.remove(key,c); c.stream.completeWithError(failed);
            }
        });
    }
}
