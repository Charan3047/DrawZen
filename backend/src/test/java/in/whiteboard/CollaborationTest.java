package in.whiteboard;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import in.whiteboard.repository.AccountRepository;
import in.whiteboard.service.*;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import java.util.*;
import java.util.concurrent.*;
import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@ActiveProfiles("test")
class CollaborationTest {
    @Autowired MembershipService access;
    @Autowired SharingService shares;
    @Autowired DrawingService draws;
    @Autowired RoomReader reader;
    @Autowired BoardService boards;
    @Autowired AccountService accounts;
    @Autowired AccountRepository users;
    @Autowired TransactionTemplate transactions;
    @Autowired EntityManager db;
    @Autowired ObjectMapper json;
    String owner, editor, viewer, board, prefix;
    @BeforeEach void setup() {
        prefix=UUID.randomUUID().toString().substring(0,10);
        owner=account("owner"); editor=account("editor"); viewer=account("viewer");
        board=boards.create(owner,"Team sketch");
    }
    String account(String role) {return accounts.register(prefix+role,role,"Test sketch 2026");}
    @AfterEach void cleanup() {
        boards.delete(board,owner);
        users.deleteAllById(List.of(owner,editor,viewer));
    }
    ObjectNode chat(String id) {return json.createObjectNode().put("text","Hello").put("requestId",id);}
    @Test void previewsRequireAnActiveEditorAndDoNotSave() throws Exception {
        shares.manage(board,owner,prefix+"viewer","viewer");
        var rooms = new LiveRooms(reader, access);
        // Use an isolated room with real membership checks, independent of the scheduler.
        var s = new org.springframework.mock.web.MockHttpSession();
        var visitor = new org.springframework.mock.web.MockHttpSession();
        String tab = UUID.randomUUID().toString(), guest = UUID.randomUUID().toString();
        var stroke = json.readTree("""
                {"id":"ink","type":"pen","width":3,"color":"#123456","opacity":1,"points":[{"x":1,"y":2}]}
                """);
        var frame = new LiveRooms.Preview(tab,1,"ink",stroke);
        try {
            rooms.connect(board,accounts.profile(owner),tab,s,true);
            rooms.connect(board,accounts.profile(viewer),guest,visitor,true);
            rooms.publish();
            long timeout = System.nanoTime()+TimeUnit.SECONDS.toNanos(5);
            while (true) {
                try { rooms.preview(board,owner,s,frame); break; }
                catch (AccessDeniedException waiting) {
                    if (System.nanoTime()>timeout) throw waiting;
                    Thread.sleep(10);
                }
            }
            assertThrows(AccessDeniedException.class,()->rooms.preview(board,viewer,visitor,
                    new LiveRooms.Preview(guest,1,"ink",stroke)));
            assertThrows(AccessDeniedException.class,()->rooms.preview(board,owner,visitor,frame));
            assertThrows(IllegalArgumentException.class,()->rooms.preview(board,owner,s,
                    new LiveRooms.Preview(tab,2,"wrongId",stroke)));
            rooms.permissionsChanged(board);
            assertThrows(AccessDeniedException.class,()->rooms.preview(board,owner,s,frame));
            var snapshot=reader.read(board,owner,-1,"");
            assertEquals(0,snapshot.revision());
            assertEquals("[]",snapshot.drawing());
        } finally { rooms.close(); }
    }

    @Test void groupLinkAndLiveFrame() {
        String token=shares.issue(board,owner,"viewer",true);
        shares.redeem(token,editor);
        shares.redeem(token,viewer);
        assertEquals(3,reader.frame(board,-1).members().size());
        assertEquals("viewer",boards.workspace(board,viewer).role());
        assertEquals(board,boards.workspace(board,owner).board().getId());
        assertNull(reader.frame(board,0).content());
        draws.apply(board,owner,"chat",chat("hello"));
        assertEquals("Hello",reader.frame(board,0).content().messages().get(0).text());
        shares.cancel(board,owner);
        assertThrows(IllegalArgumentException.class,()->shares.redeem(token,viewer));
    }
    @Test void rolesExpiryAndCancellation() {
        shares.manage(board,owner,prefix+"editor","editor");
        shares.manage(board,owner,prefix+"viewer","viewer");
        assertEquals(3,shares.list(board,owner).size());
        assertThrows(AccessDeniedException.class,()->shares.issue(board,editor,"viewer"));
        assertThrows(AccessDeniedException.class,()->shares.manage(board,viewer,prefix+"editor","remove"));
        assertThrows(AccessDeniedException.class,()->draws.checkpoint(board,viewer));
        assertThrows(AccessDeniedException.class,()->draws.apply(board,viewer,"patch",chat("bad")));
        assertEquals(1,draws.apply(board,viewer,"chat",chat("chat1")).revision());
        String expired=shares.issue(board,owner,"editor");
        transactions.executeWithoutResult(tx->db.createQuery("update BoardLink l set l.expires=0 where l.boardId=:b")
            .setParameter("b",board).executeUpdate());
        assertThrows(IllegalArgumentException.class,()->shares.redeem(expired,viewer));
        String first=shares.issue(board,owner,"viewer"), second=shares.issue(board,owner,"editor");
        shares.cancel(board,owner);
        for(String token:List.of(first,second)) assertThrows(IllegalArgumentException.class,()->shares.redeem(token,viewer));
        shares.manage(board,owner,prefix+"editor","remove");
        assertThrows(AccessDeniedException.class,()->reader.read(board,editor,0,"editor"));
    }
    @Test void concurrentRedemptionHasOneWinner() throws Exception {
        String token=shares.issue(board,owner,"viewer");
        var pool=Executors.newFixedThreadPool(2);
        var start=new CountDownLatch(1);
        try {
            var results=new ArrayList<Future<Boolean>>();
            for(String user:List.of(editor,viewer)) results.add(pool.submit(()->{
                start.await();
                try {shares.redeem(token,user);return true;} catch(IllegalArgumentException e){return false;}
            }));
            start.countDown();
            assertNotEquals(results.get(0).get(10,TimeUnit.SECONDS),results.get(1).get(10,TimeUnit.SECONDS));
            assertEquals(2,shares.list(board,owner).size());
        } finally {pool.shutdownNow();}
    }
    ObjectNode patch(String id) {
        var op=json.createObjectNode().put("requestId",id);
        op.putArray("remove"); var o=op.putArray("add").addObject();
        o.put("id",id).put("type","pen").put("width",3).put("color","#112233").put("opacity",1);
        o.putArray("points").addObject().put("x",5).put("y",6);
        return op;
    }
    @Test void twoWritersAndLostAcknowledgement() throws Exception {
        shares.manage(board,owner,prefix+"editor","editor");
        var pool=Executors.newFixedThreadPool(2);
        var start=new CountDownLatch(1);
        try {
            var a=pool.submit(()->{start.await();return draws.apply(board,owner,"patch",patch("a")).revision();});
            var b=pool.submit(()->{start.await();return draws.apply(board,editor,"patch",patch("b")).revision();});
            start.countDown();
            assertEquals(Set.of(1L,2L),Set.of(a.get(10,TimeUnit.SECONDS),b.get(10,TimeUnit.SECONDS)));
        } finally {pool.shutdownNow();}
        var ack=draws.apply(board,editor,"patch",patch("b"));
        assertTrue(ack.duplicate()); assertEquals(2,ack.revision());
        var snap=reader.read(board,editor,-1,"");
        assertEquals(2,json.readTree(snap.drawing()).size());
        assertNull(reader.read(board,editor,2,"editor"));
        shares.manage(board,owner,prefix+"editor","viewer");
        assertEquals("viewer",reader.read(board,editor,2,"editor").role());
        draws.apply(board,editor,"chat",chat("lost"));
        assertTrue(draws.apply(board,editor,"chat",chat("lost")).duplicate());
        assertEquals(1,reader.read(board,editor,2,"viewer").messages().size());
    }
    @Test void checkpointRetentionAndCheckedRestore() {
        draws.apply(board,owner,"patch",patch("a"));
        for(int i=0;i<13;i++)draws.checkpoint(board,owner);
        var list=draws.versions(board,owner);
        assertEquals(12,list.size());
        draws.apply(board,owner,"patch",patch("b"));
        var payload=json.createObjectNode().put("checkpoint",list.get(0).id()).put("base",1).put("requestId","restore");
        assertThrows(ResponseStatusException.class,()->draws.apply(board,owner,"restore",payload));
        var restored=draws.apply(board,owner,"restore",payload.put("base",2));
        assertEquals(3,restored.revision()); assertFalse(restored.drawing().contains("\"id\":\"b\""));
    }
}
