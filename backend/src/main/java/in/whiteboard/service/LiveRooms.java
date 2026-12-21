package in.whiteboard.service;

import in.whiteboard.entity.Account;
import com.fasterxml.jackson.databind.JsonNode;
import jakarta.servlet.http.HttpSession;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import java.util.*;
import java.util.concurrent.*;

@Service
public class LiveRooms {
    record Cursor(double x,double y) {}
    public record Peer(String tab,String name,Cursor cursor) {}
    private static final class Client {
        String board,user,tab,name;
        volatile String role="";
        long revision=-1;
        boolean delta;
        // Only recent edits can be replayed. Gaps use a full snapshot.
        final ConcurrentNavigableMap<Long,Patch> patches = new ConcurrentSkipListMap<>();
        volatile Cursor cursor;
        HttpSession session;
        SseEmitter stream=new SseEmitter(120000L);
    }
    private final ConcurrentHashMap<String,Client> clients=new ConcurrentHashMap<>();
    private final RoomReader reader;
    private final MembershipService access;
    public LiveRooms(RoomReader reader,MembershipService access) {this.reader=reader;this.access=access;}

    public record Patch(long revision,JsonNode add,JsonNode remove) {}

    public void committed(String board,long revision,JsonNode add,JsonNode remove) {
        var patch = new Patch(revision,add,remove);
        for (var client : clients.values()) {
            if (client.delta && board.equals(client.board)) {
                client.patches.put(revision,patch);
                while (client.patches.size()>16) client.patches.pollFirstEntry();
            }
        }
        dirty.add(board);
        schedule(board,clients.values().stream().filter(c -> board.equals(c.board)).toList());
    }

    public SseEmitter connect(String board,Account account,String tab,HttpSession session,boolean delta) {
        UUID.fromString(tab);
        access.requireMember(board,account.getId());
        Client c=new Client();
        c.delta=delta;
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

        Check.require(Double.isFinite(x) && Double.isFinite(y) && Math.abs(x)<=100000 && Math.abs(y)<=100000,"Invalid cursor.");
        Client c=clients.get(board+"/"+user+"/"+tab);
        if(c!=null && !c.role.isEmpty()) c.cursor=new Cursor(x,y);
    }

    public RoomReader.Snapshot snapshot(String board,String user) {
        return reader.read(board,user,-1,"");
    }

    private final Set<String> dirty = ConcurrentHashMap.newKeySet();
    private final Set<String> refreshing = ConcurrentHashMap.newKeySet();
    private final ExecutorService workers = Executors.newFixedThreadPool(3);

    @jakarta.annotation.PreDestroy
    void stop() { workers.shutdownNow(); }

    @Scheduled(fixedDelay=350)
    public void publish() {
        Map<String,List<Client>> groups = new HashMap<>();
        clients.values().forEach(c -> groups.computeIfAbsent(c.board,k -> new ArrayList<>()).add(c));
        groups.forEach(this::schedule);
    }

    private void schedule(String board,List<Client> group) {
        if (group.isEmpty()) {
            dirty.remove(board);
            return;
        }
        if (!refreshing.add(board)) return;
        workers.execute(() -> {
            dirty.remove(board);
            try { refresh(board,group); }
            finally {
                refreshing.remove(board);
                // A commit during delivery should not have to wait for the next timer.
                if (dirty.remove(board)) schedule(board,clients.values().stream()
                        .filter(c -> board.equals(c.board)).toList());
            }
        });
    }

    private void refresh(String board,List<Client> group) {
        Map<String,RoomReader.Version> active = new HashMap<>();
        // Recheck membership before every delivery. Only read a full board on a gap.
        reader.versions(board).forEach(v -> active.put(v.user(),v));
        RoomReader.Frame frame = null;
        var peers = group.stream().filter(p -> active.containsKey(p.user))
                .map(p -> new Peer(p.tab,p.name,p.cursor)).toList();
        for (Client c : group) {
            String key = board+"/"+c.user+"/"+c.tab;
            if (clients.get(key)!=c) continue;
            try {
                c.session.getCreationTime();
                var version = active.get(c.user);
                if (version==null) throw new AccessDeniedException("Revoked");
                if (version.revision()!=c.revision || !version.role().equals(c.role)) {
                    if (c.delta && c.role.equals(version.role()) && c.revision<version.revision()) {
                        var batch = new ArrayList<>(c.patches.subMap(c.revision,false,version.revision(),true).values());
                        if (batch.size()==version.revision()-c.revision) {
                            for (Patch patch : batch) {
                                c.stream.send(SseEmitter.event().name("patch").id(Long.toString(patch.revision())).data(patch));
                                c.revision=patch.revision();
                            }
                        }
                    }
                    if (c.revision!=version.revision() || !c.role.equals(version.role())) {
                        if (frame==null) frame=reader.frame(board,-1);
                        var member=frame.members().stream().filter(m -> m.user().equals(c.user))
                                .findFirst().orElseThrow(() -> new AccessDeniedException("Revoked"));
                        var data=frame.content();
                        var snap=new RoomReader.Snapshot(data.revision(),member.role(),data.drawing(),data.background(),data.messages());
                        c.stream.send(SseEmitter.event().name("state").id(Long.toString(snap.revision())).data(snap));
                        c.revision=snap.revision();
                        c.role=snap.role();
                    }
                    c.patches.headMap(c.revision,true).clear();
                }
                c.stream.send(SseEmitter.event().name("presence").data(peers));
            } catch (AccessDeniedException | IllegalStateException denied) {
                clients.remove(key,c);
                try { c.stream.send(SseEmitter.event().name("revoked").data("Access changed")); }
                catch (Exception ignored) {}
                c.stream.complete();
            } catch (Exception failed) {
                clients.remove(key,c);
                c.stream.completeWithError(failed);
            }
        }
    }
}
