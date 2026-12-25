// Standalone read-only probe. No modification or rebuild of the NPU extension.
#include <cstdio>
#include <deep_gemm/layout/mega_moe.hpp>
using namespace deep_gemm::mega_moe::layout;
int main() {
    for (auto p : {8u, 16u})
    for (auto e : {384u, 392u, 400u, 416u}) {
        if (e % p) continue;
        for (auto t : {8192u, 16384u, 32768u}) {
            Workspace w{{p, e, 1, t, 6, 5120, 2304}};
            printf("    (%u, %u, %u): (", p,e,t);
            const uint64_t vals[] = {
                w.num_aligned_bytes, w.input.acts.data.offset, w.routed.l1_acts.data.offset,
                w.shared_l2_acts.data.offset, w.expert_token_topk_idx.offset, w.expert_src_m_end.offset
            };
            for (int i=0;i<6;i++) printf("%s%llu",i?", ":"",(unsigned long long)vals[i]);
            puts("),");
        }
    }
}
