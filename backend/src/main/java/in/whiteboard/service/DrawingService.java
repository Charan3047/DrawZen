package in.whiteboard.service;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import in.whiteboard.entity.*;
import jakarta.persistence.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class DrawingService {
    private final EntityManager db;
    private final MembershipService access;
    private final ObjectMapper json;
    public DrawingService(EntityManager db, MembershipService access,ObjectMapper json) {
        this.db=db; this.access=access; this.json=json;
    }
    public record Result(long revision, boolean duplicate,String drawing,String background) {}

    @Transactional
    public Result replace(String id,String user,JsonNode body) {
        return apply(id,user,"replace",body);
    }

    @Transactional
    public Result apply(String id,String user,String type,JsonNode body) {
        Board board=db.find(Board.class,id,LockModeType.PESSIMISTIC_WRITE);
        if(board==null) throw MembershipService.denied();
        if(type.equals("chat")) access.requireMember(id,user); else access.requireEditor(id,user);
        var key=new Receipt.Key(id,user,Check.text(body,"requestId",64));
        boolean duplicate=db.find(Receipt.class,key)!=null;
        if(!duplicate) {
            switch(type) {
                case "chat" -> {
                    var message=new ChatMessage();
                    message.boardId=id; message.accountId=user;
                    message.body=Check.text(body,"text",2000); message.sentAt=System.currentTimeMillis();
                    message.revision=board.getRevision()+1;
                    db.persist(message); board.touch();
                }
                case "replace","restore" -> {
                    var base=body.path("base");
                    Check.require(base.isIntegralNumber() && base.canConvertToLong(),"Invalid revision.");
                    if(base.longValue()!=board.getRevision()) throw new ResponseStatusException(HttpStatus.CONFLICT);
                    if(type.equals("restore")) {
                        var cp=db.find(Checkpoint.class,Check.text(body,"checkpoint",36));
                        Check.require(cp!=null && cp.boardId.equals(id),"Checkpoint unavailable.");
                        write(board,parse(cp.drawing),board.getBackground());
                    } else write(board,body.path("objects"),Check.color(body,"background"));
                }
                case "patch" -> {
                    // A completed pen or eraser gesture changes only its own object IDs.
                    var items=new LinkedHashMap<String,JsonNode>();
                    parse(board.getDrawing()).forEach(o->items.put(o.get("id").asText(),o));
                    var remove=body.path("remove");
                    var add=body.path("add");
                    Check.require(remove.isArray() && remove.size()<=10000,"Invalid removal list.");
                    Check.drawing(add);
                    remove.forEach(k->{Check.require(k.isTextual(),"Invalid object ID."); items.remove(k.asText());});
                    add.forEach(o->Check.require(items.putIfAbsent(o.get("id").asText(),o)==null,"Object already exists."));
                    // Reuse the validated JSON nodes instead of serializing and parsing them again.
                    var combined = json.createArrayNode();
                    combined.addAll(items.values());
                    write(board,combined,board.getBackground());
                }
                default -> throw new IllegalArgumentException("Unknown operation.");
            }
            db.persist(new Receipt(key));
            db.flush();
        }
        return new Result(board.getRevision(),duplicate,board.getDrawing(),board.getBackground());
    }

    private JsonNode parse(String value) {
        try { return json.readTree(value); }
        catch(com.fasterxml.jackson.core.JsonProcessingException ex) { throw new IllegalStateException(ex); }
    }
    private void write(Board board,JsonNode objects,String background) {
        String drawing=objects.toString();
        Check.require(drawing.getBytes(StandardCharsets.UTF_8).length<=4500000,"Drawing exceeds 4.5 MB.");
        Check.drawing(objects);
        board.replaceDrawing(drawing,background);
    }

    public record Version(String id,long stamp,int items) {}
    @Transactional(readOnly=true)
    public List<Version> versions(String id,String user) {
        access.requireMember(id,user);
        return db.createQuery("select new in.whiteboard.service.DrawingService$Version(c.id,c.stamp,c.items) from Checkpoint c where c.boardId=:b order by c.stamp desc,c.id desc",Version.class)
                .setParameter("b",id).getResultList();
    }
    @Transactional
    public void checkpoint(String id,String user) {
        Board b=db.find(Board.class,id,LockModeType.PESSIMISTIC_WRITE);
        if(b==null) throw MembershipService.denied();
        access.requireEditor(id,user);
        var prior=versions(id,user);
        Checkpoint cp=new Checkpoint();
        cp.id=UUID.randomUUID().toString(); cp.boardId=id; cp.drawing=b.getDrawing();
        cp.items=parse(cp.drawing).size();
        cp.stamp=Math.max(System.currentTimeMillis(),prior.isEmpty()?0:prior.get(0).stamp()+1);
        db.persist(cp);
        for(int i=11;i<prior.size();i++) db.remove(db.getReference(Checkpoint.class,prior.get(i).id()));
    }
}
