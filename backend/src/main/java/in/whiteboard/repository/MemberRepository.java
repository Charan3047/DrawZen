package in.whiteboard.repository;

import in.whiteboard.entity.Member;
import in.whiteboard.entity.MemberId;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface MemberRepository extends JpaRepository<Member, MemberId> {
    // Dashboard rows omit the potentially large drawing column.
    interface BoardRow {
        String getId();
        String getTitle();
        String getAccessLevel();
    }

    @Query("""
            select b.id as id, b.title as title, m.accessLevel as accessLevel
            from Member m join m.board b
            where m.id.accountId = :accountId
            order by b.updatedAt desc, b.id
            """)
    List<BoardRow> listBoards(@Param("accountId") String accountId);
}
