package in.whiteboard.entity;

import jakarta.persistence.*;
import java.io.Serializable;
import java.util.Objects;

@Entity
@Table(name="messages")
@IdClass(ChatMessage.Key.class)
public class ChatMessage {
    @Id @Column(name="board_id", length=36) public String boardId;
    @Id public long revision;
    @Column(name="account_id", length=36, nullable=false) public String accountId;
    @Column(nullable=false, length=2000) public String body;
    @Column(name="sent_at", nullable=false) public long sentAt;

    public static class Key implements Serializable {
        public String boardId;
        public long revision;
        public boolean equals(Object other) {
            return other instanceof Key k && revision == k.revision && Objects.equals(boardId,k.boardId);
        }
        public int hashCode() { return Objects.hash(boardId,revision); }
    }
}
