package in.whiteboard.entity;

import jakarta.persistence.Column;
import jakarta.persistence.EmbeddedId;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;

@Entity
@Table(name = "members")
public class Member {
    @EmbeddedId
    private MemberId id;

    // The embedded key writes both foreign keys. These joins only read them.
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "board_id", insertable = false, updatable = false)
    private Board board;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "account_id", insertable = false, updatable = false)
    private Account account;

    @Column(name = "access_level", nullable = false, length = 10)
    private String accessLevel;

    protected Member() {
    }

    public static Member ownerOf(Board board, Account account) {
        Member member = new Member();
        member.id = new MemberId(board.getId(), account.getId());
        member.board = board;
        member.account = account;
        member.accessLevel = "owner";
        return member;
    }

    public MemberId getId() {
        return id;
    }

    public void changeRole(String role) { this.accessLevel = role; }

    public String getAccessLevel() {
        return accessLevel;
    }
}
