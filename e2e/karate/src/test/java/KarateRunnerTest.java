import io.karatelabs.junit6.Karate;

class KarateRunnerTest {

    /**
     * hierarchical(false) is load-bearing. In hierarchical mode the Karate 2.0
     * JUnit 6 bridge reports ONE surefire testcase per feature, carrying the
     * result of that feature's LAST scenario only. From 2026-03-26 (Karate 2.0
     * adoption) to 2026-11-28 CI therefore saw 26 tests and missed 6 failing
     * scenarios whose features ended with a passing one. Flat mode reports every
     * scenario (98 testcases), so a failure anywhere fails the job.
     *
     * Note: -Dkarate.options is NOT honored by this runner (Karate.run(...) fixes
     * the path). The CI canary job passes it but runs the whole suite; that is
     * intentional as of 2026-11-28 — the full suite is the gate.
     */
    @Karate.Test
    Karate testAll() {
        return Karate.run("classpath:features").relativeTo(getClass()).hierarchical(false);
    }
}
