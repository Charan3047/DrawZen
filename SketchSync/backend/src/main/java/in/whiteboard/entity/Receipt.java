package in.whiteboard.entity;

import jakarta.persistence.*;
import java.io.Serializable;
import java.util.Objects;

@Entity
@Table(name = "receipts")
public class Receipt {
    @EmbeddedId
    private Key id;

    protected Receipt() {}
    public Receipt(Key id) { this.id = id; }

    @Embeddable
    public static class Key implements Serializable {
        @Column(name = "board_id", length = 36)
        private String board;
        @Column(name = "account_id", length = 36)
        private String account;
        @Column(name = "op_id", length = 64)
        private String operation;

        public Key() {}
        public Key(String board, String account, String operation) {
            this.board = board;
            this.account = account;
            this.operation = operation;
        }

        @Override public boolean equals(Object obj) {
            return obj instanceof Key k && Objects.equals(board, k.board)
                    && Objects.equals(account, k.account) && Objects.equals(operation, k.operation);
        }

        @Override public int hashCode() { return Objects.hash(board, account, operation); }
    }
}
