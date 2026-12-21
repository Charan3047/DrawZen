package in.whiteboard.service;

import in.whiteboard.entity.*;
import in.whiteboard.repository.AccountRepository;
import jakarta.persistence.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;
import java.security.*;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.*;

@Service
@Transactional(isolation=Isolation.READ_COMMITTED)
public class SharingService {
    private final EntityManager db;
    private final MembershipService access;
    private final AccountRepository accounts;
    private final SecureRandom random = new SecureRandom();

    public SharingService(EntityManager db, MembershipService access, AccountRepository accounts) {
        this.db=db; this.access=access; this.accounts=accounts;
    }

    private void lock(String board) {
        if (db.find(Board.class,board,LockModeType.PESSIMISTIC_WRITE)==null)
            throw MembershipService.denied();
    }

    private void validRole(String role) {
        Check.require(Set.of("viewer","editor").contains(role),"Choose editor or viewer.");
    }

    public record Participant(String username, String name, String role) {}
    public List<Participant> list(String board,String owner) {
        access.requireOwner(board,owner);
        return db.createQuery("select new in.whiteboard.service.SharingService$Participant(a.username,a.displayName,m.accessLevel) from Member m join m.account a where m.id.boardId=:b order by a.username",Participant.class)
                .setParameter("b",board).getResultList();
    }

    public void manage(String board,String owner,String username,String role) {
        lock(board);
        access.requireOwner(board,owner);
        Account account=accounts.findByUsername(username.strip().toLowerCase(Locale.ROOT))
                .orElseThrow(()->new IllegalArgumentException("Unknown username."));
        Check.require(!account.getId().equals(owner),"Owner access cannot be changed.");
        Member member=db.find(Member.class,new MemberId(board,account.getId()));
        if ("remove".equals(role)) { if(member!=null) db.remove(member); return; }
        validRole(role);
        grant(board,account,member,role);
    }

    private void grant(String board,Account user,Member current,String role) {
        if(current==null) {
            current=Member.ownerOf(db.getReference(Board.class,board),user);
            current.changeRole(role);
            db.persist(current);
        } else current.changeRole(role);
    }

    static String digest(String token) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(token.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }

    public String issue(String board,String owner,String role) {
        return issue(board,owner,role,false);
    }

    public String issue(String board,String owner,String role,boolean group) {
        lock(board); access.requireOwner(board,owner); validRole(role);
        byte[] bytes=new byte[32];
        random.nextBytes(bytes);
        // The prefix is covered by the digest. Removing or adding it invalidates the token.
        String token=(group ? "group-" : "") + HexFormat.of().formatHex(bytes);
        BoardLink link=new BoardLink();
        link.boardId=board; link.digest=digest(token); link.role=role;
        link.expires=System.currentTimeMillis()+Duration.ofDays(group ? 30 : 7).toMillis();
        db.persist(link);
        return token;
    }

    public void cancel(String board,String owner) {
        lock(board); access.requireOwner(board,owner);
        db.createQuery("delete from BoardLink l where l.boardId=:b").setParameter("b",board).executeUpdate();
    }

    public String redeem(String token,String user) {
        String hash=digest(token);
        // Look up only the board ID. Load the token entity after acquiring the board lock.
        var ids=db.createQuery("select l.boardId from BoardLink l where l.digest=:h",String.class)
                .setParameter("h",hash).getResultList();
        Check.require(!ids.isEmpty(),"This link was used or cancelled. Ask the owner for a group link.");
        String board=ids.get(0);
        lock(board);
        BoardLink link=db.find(BoardLink.class,hash,LockModeType.PESSIMISTIC_WRITE);
        Check.require(link!=null && link.expires>System.currentTimeMillis(),"This invitation expired or was cancelled.");
        Member member=db.find(Member.class,new MemberId(board,user));
        if(member==null || ("viewer".equals(member.getAccessLevel()) && "editor".equals(link.role)))
            grant(board,db.getReference(Account.class,user),member,link.role);
        if (!token.startsWith("group-")) db.remove(link);
        return board;
    }
}
