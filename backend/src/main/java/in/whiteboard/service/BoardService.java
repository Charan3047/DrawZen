package in.whiteboard.service;

import in.whiteboard.entity.*;
import in.whiteboard.repository.*;
import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly = true)
public class BoardService {
    private final AccountRepository accounts;
    private final BoardRepository boards;
    private final MemberRepository members;
    private final MembershipService access;
    private final EntityManager entities;

    public BoardService(AccountRepository accounts, BoardRepository boards, MemberRepository members,
                        MembershipService access, EntityManager entities) {
        this.accounts = accounts;
        this.boards = boards;
        this.members = members;
        this.access = access;
        this.entities = entities;
    }

    // One projection or lookup needs no multi-statement transaction.
    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.SUPPORTS, readOnly = true)
    public List<MemberRepository.BoardRow> list(String accountId) {
        return members.listBoards(accountId);
    }

    public record Workspace(Board board, String role) {}

    // One projection or lookup needs no multi-statement transaction.
    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.SUPPORTS, readOnly = true)
    public Workspace workspace(String boardId, String accountId) {
        return entities.createQuery("select new in.whiteboard.service.BoardService$Workspace(m.board,m.accessLevel) from Member m where m.id.boardId=:board and m.id.accountId=:user and m.accessLevel in ('owner','viewer','editor')", Workspace.class)
                .setParameter("board",boardId).setParameter("user",accountId)
                .getResultList().stream().findFirst().orElseThrow(MembershipService::denied);
    }

    public Board open(String boardId, String accountId) {
        access.requireMember(boardId, accountId);
        return boards.findById(boardId).orElseThrow(MembershipService::denied);
    }

    @Transactional
    public String create(String accountId, String title) {
        return create(accountId, title, "#ffffff");
    }

    @Transactional
    public String create(String accountId, String title, String background) {
        if (background == null || !background.matches("#[0-9a-fA-F]{6}"))
            throw new IllegalArgumentException("Select a valid background colour.");
        if (title == null || title.isBlank() || title.strip().length() > 120)
            throw new IllegalArgumentException("Use a board title of 1–120 characters.");
        Account owner = accounts.findById(accountId).orElseThrow(MembershipService::denied);
        Board board = boards.save(new Board(title.strip(), background));
        members.save(Member.ownerOf(board, owner));
        return board.getId();
    }

    @Transactional
    public void delete(String boardId, String accountId) {
        Board board = entities.find(Board.class, boardId, LockModeType.PESSIMISTIC_WRITE);
        if (board == null) throw MembershipService.denied();
        access.requireOwner(boardId, accountId);
        // Let the database cascade in one statement. The permission check may
        // already have loaded the owner membership into this persistence context.
        entities.flush();
        entities.createQuery("delete from Board b where b.id=:id")
                .setParameter("id", boardId).executeUpdate();
        entities.clear();
    }
}
