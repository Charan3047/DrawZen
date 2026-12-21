package in.whiteboard.repository;

import in.whiteboard.entity.Account;
import in.whiteboard.entity.Board;
import in.whiteboard.entity.Member;
import in.whiteboard.entity.MemberId;
import jakarta.persistence.EntityManager;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.test.context.ActiveProfiles;

import static org.junit.jupiter.api.Assertions.*;

@DataJpaTest(showSql = false)
@ActiveProfiles("test")
class BoardPersistenceTest {
    @Autowired AccountRepository accounts;
    @Autowired BoardRepository boards;
    @Autowired MemberRepository members;
    @Autowired EntityManager entityManager;

    @Test
    void ownerCanListBoardAndDeletingBoardCascadesToMembership() {
        assertEquals("whiteboard_test",
                entityManager.createNativeQuery("select database()").getSingleResult());

        String suffix = UUID.randomUUID().toString().substring(0, 12);
        Account owner = accounts.save(new Account("owner_" + suffix, "Owner", "unused-in-test"));
        Account other = accounts.save(new Account("other_" + suffix, "Other", "unused-in-test"));
        Board board = boards.save(new Board("First sketch"));
        members.saveAndFlush(Member.ownerOf(board, owner));
        entityManager.clear();

        assertEquals(owner.getId(), accounts.findByUsername(owner.getUsername()).orElseThrow().getId());
        MemberId key = new MemberId(board.getId(), owner.getId());
        assertEquals("owner", members.findById(key).orElseThrow().getAccessLevel());

        var rows = members.listBoards(owner.getId());
        assertEquals(1, rows.size());
        assertEquals(board.getId(), rows.get(0).getId());
        assertEquals("First sketch", rows.get(0).getTitle());
        assertEquals("owner", rows.get(0).getAccessLevel());
        assertTrue(members.listBoards(other.getId()).isEmpty());

        Board stored = boards.findById(board.getId()).orElseThrow();
        assertEquals(0L, stored.getRevision().longValue());
        assertEquals("[]", stored.getDrawing());
        assertEquals("#ffffff", stored.getBackground());

        boards.delete(stored);
        boards.flush();
        entityManager.clear();
        assertFalse(members.existsById(key));
        assertTrue(accounts.existsById(owner.getId()));
    }
}
