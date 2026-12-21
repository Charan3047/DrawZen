package in.whiteboard.service;

import jakarta.persistence.EntityManager;
import in.whiteboard.entity.*;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;

@Service
public class RoomReader {
    private final EntityManager db;
    private final MembershipService access;
    public RoomReader(EntityManager db,MembershipService access) {this.db=db;this.access=access;}
    public record Line(long revision,String name,String text,long time) {}
    public record Snapshot(long revision,String role,String drawing,String background,List<Line> messages) {}

    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Snapshot read(String id,String user,long previous,String oldRole) {
        String role=access.requireMember(id,user);
        long revision=db.createQuery("select b.revision from Board b where b.id=:id",Long.class)
                .setParameter("id",id).getSingleResult();
        if(revision==previous && role.equals(oldRole)) return null;
        Board b=db.find(Board.class,id);
        var lines=db.createQuery("select new in.whiteboard.service.RoomReader$Line(m.revision,a.displayName,m.body,m.sentAt) from ChatMessage m, Account a where m.boardId=:b and m.accountId=a.id order by m.revision desc",Line.class)
                .setParameter("b",id).setMaxResults(200).getResultList();
        Collections.reverse(lines);
        return new Snapshot(revision,role,b.getDrawing(),b.getBackground(),lines);
    }
}
