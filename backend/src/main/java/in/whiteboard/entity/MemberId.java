package in.whiteboard.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Embeddable;
import java.io.Serializable;
import java.util.Objects;

@Embeddable
public class MemberId implements Serializable {
    private static final long serialVersionUID = 1L;

    @Column(name = "board_id", nullable = false, length = 36)
    private String boardId;

    @Column(name = "account_id", nullable = false, length = 36)
    private String accountId;

    public MemberId() {
    }

    public MemberId(String boardId, String accountId) {
        this.boardId = boardId;
        this.accountId = accountId;
    }

    public String getBoardId() {
        return boardId;
    }

    public String getAccountId() {
        return accountId;
    }

    @Override
    public boolean equals(Object other) {
        if (this == other) return true;
        if (!(other instanceof MemberId id)) return false;
        return Objects.equals(boardId, id.boardId) && Objects.equals(accountId, id.accountId);
    }

    @Override
    public int hashCode() {
        return Objects.hash(boardId, accountId);
    }
}
