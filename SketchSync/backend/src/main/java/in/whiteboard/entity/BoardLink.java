package in.whiteboard.entity;

import jakarta.persistence.*;

@Entity
@Table(name="board_links")
public class BoardLink {
    @Id @Column(name="token_hash", length=64) public String digest;
    @Column(name="board_id", nullable=false, length=36) public String boardId;
    @Column(name="access_level", nullable=false, length=10) public String role;
    @Column(name="expires_at", nullable=false) public long expires;
}
