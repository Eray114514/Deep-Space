// This file is part of the FidelityFX SDK.
//
// Copyright (C) 2026 Advanced Micro Devices, Inc.
// 
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files(the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and /or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions :
//
// The above copyright notice and this permission notice shall be included in
// all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
// THE SOFTWARE.

// Port of ffx_fsr3upscaler_shading_change_pyramid_pass.hlsl (60f4ea8), Slang WGSL backend.
// See tools/fsr/port-shaders.py for the annotated WebGPU adaptations.
struct SLANG_ParameterGroup_cbSPD_std140_0
{
    @align(16) mips_0 : u32,
    @align(4) numWorkGroups_0 : u32,
    @align(8) workGroupOffset_0 : vec2<u32>,
    @align(16) renderSize_0 : vec2<u32>,
};

@group(0) @binding(0) var<uniform> cbSPD_0 : SLANG_ParameterGroup_cbSPD_std140_0;
struct SLANG_ParameterGroup_cbFSR3Upscaler_std140_0
{
    @align(16) iRenderSize_0 : vec2<i32>,
    @align(8) iPreviousFrameRenderSize_0 : vec2<i32>,
    @align(16) iUpscaleSize_0 : vec2<i32>,
    @align(8) iPreviousFrameUpscaleSize_0 : vec2<i32>,
    @align(16) iMaxRenderSize_0 : vec2<i32>,
    @align(8) iMaxUpscaleSize_0 : vec2<i32>,
    @align(16) fDeviceToViewDepth_0 : vec4<f32>,
    @align(16) fJitter_0 : vec2<f32>,
    @align(8) fPreviousFrameJitter_0 : vec2<f32>,
    @align(16) fMotionVectorScale_0 : vec2<f32>,
    @align(8) fDownscaleFactor_0 : vec2<f32>,
    @align(16) fMotionVectorJitterCancellation_0 : vec2<f32>,
    @align(8) fTanHalfFOV_0 : f32,
    @align(4) fJitterSequenceLength_0 : f32,
    @align(16) fDeltaTime_0 : f32,
    @align(4) fDeltaPreExposure_0 : f32,
    @align(8) fViewSpaceToMetersFactor_0 : f32,
    @align(4) fFrameIndex_0 : f32,
    @align(16) fVelocityFactor_0 : f32,
    @align(4) fReactivenessScale_0 : f32,
    @align(8) fShadingChangeScale_0 : f32,
    @align(4) fAccumulationAddedPerFrame_0 : f32,
    @align(16) fMinDisocclusionAccumulation_0 : f32,
};

@group(0) @binding(1) var<uniform> cbFSR3Upscaler_0 : SLANG_ParameterGroup_cbFSR3Upscaler_std140_0;
@group(0) @binding(2) var r_dilated_motion_vectors_0 : texture_2d<f32>;

@group(0) @binding(3) var r_current_luma_0 : texture_2d<f32>;

@group(0) @binding(4) var r_input_exposure_0 : texture_2d<f32>;

@group(0) @binding(5) var r_previous_luma_0 : texture_2d<f32>;

@group(0) @binding(6) var rw_spd_mip0_0 : texture_storage_2d<rgba16float, write>;

@group(0) @binding(7) var rw_spd_mip1_0 : texture_storage_2d<rgba16float, write>;

@group(0) @binding(8) var rw_spd_mip2_0 : texture_storage_2d<rgba16float, write>;

const iSampleOffsets_0 : array<vec2<i32>, i32(5)> = array<vec2<i32>, i32(5)>( vec2<i32>(i32(0), i32(0)), vec2<i32>(i32(-1), i32(0)), vec2<i32>(i32(1), i32(0)), vec2<i32>(i32(0), i32(-1)), vec2<i32>(i32(0), i32(1)) );
fn MipCount_0() -> u32
{
    return cbSPD_0.mips_0;
}

fn NumWorkGroups_0() -> u32
{
    return cbSPD_0.numWorkGroups_0;
}

fn WorkGroupOffset_0() -> vec2<u32>
{
    return cbSPD_0.workGroupOffset_0;
}

fn ffxBitfieldExtract_0( src_0 : u32,  off_0 : u32,  bits_0 : u32) -> u32
{
    return (((src_0 >> (off_0))) & ((((u32(1) << (bits_0))) - u32(1))));
}

fn ffxBitfieldInsertMask_0( src_1 : u32,  ins_0 : u32,  bits_1 : u32) -> u32
{
    var mask_0 : u32 = ((u32(1) << (bits_1))) - u32(1);
    return (((ins_0 & (mask_0))) | (((src_1 & ((~mask_0))))));
}

fn ffxRemapForWaveReduction_0( a_0 : u32) -> vec2<u32>
{
    return vec2<u32>(ffxBitfieldInsertMask_0(ffxBitfieldExtract_0(a_0, u32(2), u32(3)), a_0, u32(1)), ffxBitfieldInsertMask_0(ffxBitfieldExtract_0(a_0, u32(3), u32(3)), ffxBitfieldExtract_0(a_0, u32(1), u32(2)), u32(2)));
}

fn RenderSize_0() -> vec2<i32>
{
    return cbFSR3Upscaler_0.iRenderSize_0;
}

fn ffxMin_0( x_0 : i32,  y_0 : i32) -> i32
{
    return min(x_0, y_0);
}

fn ffxMax_0( x_1 : i32,  y_1 : i32) -> i32
{
    return max(x_1, y_1);
}

fn ClampLoad_0( iPxSample_0 : vec2<i32>,  iPxOffset_0 : vec2<i32>,  iTextureSize_0 : vec2<i32>) -> vec2<i32>
{
    var _S1 : vec2<i32> = iPxSample_0 + iPxOffset_0;
    var result_0 : vec2<i32> = _S1;
    result_0[i32(0)] = ffxMax_0(i32(0), ffxMin_0(_S1.x, iTextureSize_0.x - i32(1)));
    result_0[i32(1)] = ffxMax_0(i32(0), ffxMin_0(result_0.y, iTextureSize_0.y - i32(1)));
    return result_0;
}

fn LoadDilatedMotionVector_0( iPxInput_0 : vec2<u32>) -> vec2<f32>
{
    var _S2 : vec3<i32> = vec3<i32>(vec3<u32>(iPxInput_0, u32(0)));
    return (textureLoad((r_dilated_motion_vectors_0), ((_S2)).xy, ((_S2)).z).xy);
}

fn Jitter_0() -> vec2<f32>
{
    return cbFSR3Upscaler_0.fJitter_0;
}

fn LoadCurrentLuma_0( iPxPos_0 : vec2<u32>) -> f32
{
    var _S3 : vec3<i32> = vec3<i32>(vec3<u32>(iPxPos_0, u32(0)));
    return (textureLoad((r_current_luma_0), ((_S3)).xy, ((_S3)).z).x);
}

fn Exposure_0() -> f32
{
    const _S4 : vec3<i32> = vec3<i32>(vec3<u32>(vec2<u32>(u32(0), u32(0)), u32(0)));
    var exposure_0 : f32 = (textureLoad((r_input_exposure_0), ((_S4)).xy, ((_S4)).z).xy).x;
    var exposure_1 : f32;
    if(exposure_0 == 0.0f)
    {
        exposure_1 = 1.0f;
    }
    else
    {
        exposure_1 = exposure_0;
    }
    return exposure_1;
}

fn ffxPow_0( x_2 : f32,  y_2 : f32) -> f32
{
    return pow(x_2, y_2);
}

fn ffxMax_1( x_3 : f32,  y_3 : f32) -> f32
{
    return max(x_3, y_3);
}

struct SampleSet_0
{
     fSamples_0 : array<f32, i32(5)>,
};

fn GetCurrentLumaBilinearSamples_0( fUv_0 : vec2<f32>) -> SampleSet_0
{
    var _S5 : vec2<i32> = RenderSize_0();
    var _S6 : vec2<f32> = vec2<f32>(_S5);
    var _S7 : vec2<i32> = vec2<i32>(floor((fUv_0 + Jitter_0() / _S6) * _S6));
    var fSet_0 : SampleSet_0;
    var iSampleIndex_0 : i32 = i32(0);
    loop
    {
        if((iSampleIndex_0 < i32(5)))
        {
        }
        else
        {
            break;
        }
        fSet_0.fSamples_0[iSampleIndex_0] = ffxMax_1(ffxPow_0(LoadCurrentLuma_0(vec2<u32>(ClampLoad_0(_S7, iSampleOffsets_0[iSampleIndex_0], _S5))) * Exposure_0(), 1.0f), 6.0999998822808266e-05f);
        iSampleIndex_0 = iSampleIndex_0 + i32(1);
    }
    return fSet_0;
}

fn PreviousFrameJitter_0() -> vec2<f32>
{
    return cbFSR3Upscaler_0.fPreviousFrameJitter_0;
}

fn PreviousFrameRenderSize_0() -> vec2<i32>
{
    return cbFSR3Upscaler_0.iPreviousFrameRenderSize_0;
}

fn IsUvInside_0( fUv_1 : vec2<f32>) -> bool
{
    var _S8 : f32 = fUv_1.x;
    var _S9 : bool;
    if((_S8 >= 0.0f))
    {
        _S9 = (_S8 <= 1.0f);
    }
    else
    {
        _S9 = false;
    }
    if(_S9)
    {
        var _S10 : f32 = fUv_1.y;
        if((_S10 >= 0.0f))
        {
            _S9 = (_S10 <= 1.0f);
        }
        else
        {
            _S9 = false;
        }
    }
    else
    {
        _S9 = false;
    }
    return _S9;
}

fn LoadPreviousLuma_0( iPxPos_1 : vec2<u32>) -> f32
{
    var _S11 : vec3<i32> = vec3<i32>(vec3<u32>(iPxPos_1, u32(0)));
    return (textureLoad((r_previous_luma_0), ((_S11)).xy, ((_S11)).z).x);
}

fn DeltaPreExposure_0() -> f32
{
    return cbFSR3Upscaler_0.fDeltaPreExposure_0;
}

struct PreviousLumaBilinearSamplesData_0
{
     fSet_1 : SampleSet_0,
     bIsExistingSample_0 : bool,
};

fn GetPreviousLumaBilinearSamples_0( fUv_2 : vec2<f32>,  fMotionVector_0 : vec2<f32>) -> PreviousLumaBilinearSamplesData_0
{
    var _S12 : vec2<i32> = PreviousFrameRenderSize_0();
    var _S13 : vec2<f32> = vec2<f32>(_S12);
    var fReprojectedUv_0 : vec2<f32> = fUv_2 + PreviousFrameJitter_0() / _S13 + fMotionVector_0;
    var data_0 : PreviousLumaBilinearSamplesData_0;
    var _S14 : bool = IsUvInside_0(fReprojectedUv_0);
    data_0.bIsExistingSample_0 = _S14;
    if(_S14)
    {
        var _S15 : vec2<i32> = vec2<i32>(floor(fReprojectedUv_0 * _S13));
        var iSampleIndex_1 : i32 = i32(0);
        loop
        {
            if((iSampleIndex_1 < i32(5)))
            {
            }
            else
            {
                break;
            }
            data_0.fSet_1.fSamples_0[iSampleIndex_1] = ffxMax_1(ffxPow_0(LoadPreviousLuma_0(vec2<u32>(ClampLoad_0(_S15, iSampleOffsets_0[iSampleIndex_1], _S12))) * DeltaPreExposure_0() * Exposure_0(), 1.0f), 6.0999998822808266e-05f);
            iSampleIndex_1 = iSampleIndex_1 + i32(1);
        }
    }
    return data_0;
}

fn ffxMin_1( x_4 : f32,  y_4 : f32) -> f32
{
    return min(x_4, y_4);
}

fn SortSet_0( fSet_2 : ptr<function, SampleSet_0>)
{
    var fTmp_0 : f32 = ffxMin_1((*fSet_2).fSamples_0[i32(0)], (*fSet_2).fSamples_0[i32(3)]);
    var _S16 : f32 = ffxMax_1((*fSet_2).fSamples_0[i32(0)], (*fSet_2).fSamples_0[i32(3)]);
    var fTmp_1 : f32 = ffxMin_1((*fSet_2).fSamples_0[i32(1)], (*fSet_2).fSamples_0[i32(4)]);
    var _S17 : f32 = ffxMax_1((*fSet_2).fSamples_0[i32(1)], (*fSet_2).fSamples_0[i32(4)]);
    var fTmp_2 : f32 = ffxMin_1(fTmp_0, (*fSet_2).fSamples_0[i32(2)]);
    var _S18 : f32 = ffxMax_1(fTmp_0, (*fSet_2).fSamples_0[i32(2)]);
    var fTmp_3 : f32 = ffxMin_1(fTmp_1, _S16);
    var _S19 : f32 = ffxMax_1(fTmp_1, _S16);
    var _S20 : f32 = ffxMax_1(fTmp_2, fTmp_3);
    (*fSet_2).fSamples_0[i32(0)] = ffxMin_1(fTmp_2, fTmp_3);
    var fTmp_4 : f32 = ffxMin_1(_S18, _S17);
    var _S21 : f32 = ffxMax_1(_S18, _S17);
    var _S22 : f32 = ffxMax_1(_S20, fTmp_4);
    (*fSet_2).fSamples_0[i32(1)] = ffxMin_1(_S20, fTmp_4);
    var fTmp_5 : f32 = ffxMin_1(_S19, _S21);
    (*fSet_2).fSamples_0[i32(4)] = ffxMax_1(_S19, _S21);
    var fTmp_6 : f32 = ffxMin_1(_S22, fTmp_5);
    (*fSet_2).fSamples_0[i32(3)] = ffxMax_1(_S22, fTmp_5);
    (*fSet_2).fSamples_0[i32(2)] = fTmp_6;
    return;
}

fn MinDividedByMax_0( v0_0 : f32,  v1_0 : f32) -> f32
{
    var m_0 : f32 = ffxMax_1(v0_0, v1_0);
    var _S23 : f32;
    if(m_0 != 0.0f)
    {
        _S23 = ffxMin_1(v0_0, v1_0) / m_0;
    }
    else
    {
        _S23 = 0.0f;
    }
    return _S23;
}

fn ComputeMinimumDifference_0( iPxPos_2 : vec2<i32>,  fSet0_0 : SampleSet_0,  fSet1_0 : SampleSet_0) -> f32
{
    var _S24 : SampleSet_0 = fSet0_0;
    var _S25 : SampleSet_0 = fSet1_0;
    SortSet_0(&(_S24));
    SortSet_0(&(_S25));
    var fMinDiff_0 : f32;
    if(((ffxMin_1(_S24.fSamples_0[i32(4)], _S25.fSamples_0[i32(4)])) > 1.17549435082228751e-38f))
    {
        fMinDiff_0 = 65503.0f;
        var i_0 : i32 = i32(0);
        var a_1 : i32 = i32(0);
        var b_0 : i32 = i32(0);
        loop
        {
            var _S26 : bool;
            if((i_0 < i32(5)))
            {
                _S26 = (fMinDiff_0 < 65504.0f);
            }
            else
            {
                _S26 = false;
            }
            if(_S26)
            {
            }
            else
            {
                break;
            }
            var _S27 : i32 = a_1;
            var _S28 : i32 = b_0;
            var fDiff_0 : f32 = _S24.fSamples_0[_S27] - _S25.fSamples_0[_S28];
            if(((abs(fDiff_0)) > 6.0999998822808266e-05f))
            {
                var fDiff_1 : f32 = f32((i32(sign((fDiff_0))))) * (1.0f - MinDividedByMax_0(_S24.fSamples_0[_S27], _S25.fSamples_0[_S28]));
                var _S29 : f32;
                if(((abs(fDiff_1)) < (abs(fMinDiff_0))))
                {
                    _S29 = fDiff_1;
                }
                else
                {
                    _S29 = fMinDiff_0;
                }
                var a_2 : i32 = a_1 + select(i32(0), i32(1), ((_S24.fSamples_0[_S27]) < (_S25.fSamples_0[_S28])));
                var b_1 : i32 = b_0 + select(i32(0), i32(1), ((_S24.fSamples_0[a_2]) >= (_S25.fSamples_0[_S28])));
                fMinDiff_0 = _S29;
                a_1 = a_2;
                b_0 = b_1;
            }
            else
            {
                fMinDiff_0 = 65504.0f;
            }
            i_0 = i_0 + i32(1);
        }
    }
    else
    {
        fMinDiff_0 = 65503.0f;
    }
    return fMinDiff_0 * f32((fMinDiff_0 < 65503.0f));
}

fn ComputeDiff_0( iPxPos_3 : vec2<i32>,  fUv_3 : vec2<f32>,  fMotionVector_1 : vec2<f32>) -> f32
{
    var fCurrentSamples_0 : SampleSet_0 = GetCurrentLumaBilinearSamples_0(fUv_3);
    var previousData_0 : PreviousLumaBilinearSamplesData_0 = GetPreviousLumaBilinearSamples_0(fUv_3, fMotionVector_1);
    var fMinDiff_1 : f32;
    if(previousData_0.bIsExistingSample_0)
    {
        fMinDiff_1 = ComputeMinimumDifference_0(iPxPos_3, fCurrentSamples_0, previousData_0.fSet_1);
    }
    else
    {
        fMinDiff_1 = 0.0f;
    }
    return fMinDiff_1;
}

fn SpdLoadSourceImage_0( iPxPos_4 : vec2<f32>,  slice_0 : u32) -> vec4<f32>
{
    var _S30 : vec2<i32> = RenderSize_0();
    var iPxSamplePos_0 : vec2<i32> = ClampLoad_0(vec2<i32>(iPxPos_4), vec2<i32>(i32(0), i32(0)), _S30);
    var fScaledAndSignedLumaDiff_0 : f32 = ComputeDiff_0(iPxSamplePos_0, (vec2<f32>(iPxSamplePos_0) + vec2<f32>(0.5f)) / vec2<f32>(_S30), LoadDilatedMotionVector_0(vec2<u32>(iPxSamplePos_0)));
    var fOutput_0 : vec4<f32> = vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f);
    fOutput_0[i32(0)] = fScaledAndSignedLumaDiff_0;
    var _S31 : f32;
    if(fScaledAndSignedLumaDiff_0 != 0.0f)
    {
        _S31 = f32((i32(sign((fScaledAndSignedLumaDiff_0)))));
    }
    else
    {
        _S31 = 0.0f;
    }
    fOutput_0[i32(1)] = _S31;
    fOutput_0[i32(2)] = 1.0f;
    return fOutput_0;
}

fn SpdReduce4_0( v0_1 : vec4<f32>,  v1_1 : vec4<f32>,  v2_0 : vec4<f32>,  v3_0 : vec4<f32>) -> vec4<f32>
{
    return (v0_1 + v1_1 + v2_0 + v3_0) * vec4<f32>(0.25f);
}

fn SpdReduceLoadSourceImage4_0( i0_0 : vec2<u32>,  i1_0 : vec2<u32>,  i2_0 : vec2<u32>,  i3_0 : vec2<u32>,  slice_1 : u32) -> vec4<f32>
{
    return SpdReduce4_0(SpdLoadSourceImage_0(vec2<f32>(vec2<i32>(i0_0)), slice_1), SpdLoadSourceImage_0(vec2<f32>(vec2<i32>(i1_0)), slice_1), SpdLoadSourceImage_0(vec2<f32>(vec2<i32>(i2_0)), slice_1), SpdLoadSourceImage_0(vec2<f32>(vec2<i32>(i3_0)), slice_1));
}

fn SpdReduceLoadSourceImage_0( base_0 : vec2<u32>,  slice_2 : u32) -> vec4<f32>
{
    return SpdReduceLoadSourceImage4_0(base_0, base_0 + vec2<u32>(u32(0), u32(1)), base_0 + vec2<u32>(u32(1), u32(0)), base_0 + vec2<u32>(u32(1), u32(1)), slice_2);
}

fn StorePyramid_0( iPxPos_5 : vec2<i32>,  outValue_0 : vec2<f32>,  index_0 : u32)
{
    if(index_0 == u32(0))
    {
        textureStore((rw_spd_mip0_0), (vec2<u32>(iPxPos_5)), vec4<f32>((outValue_0), 0, 1));
    }
    if(index_0 == u32(1))
    {
        textureStore((rw_spd_mip1_0), (vec2<u32>(iPxPos_5)), vec4<f32>((outValue_0), 0, 1));
    }
    if(index_0 == u32(2))
    {
        textureStore((rw_spd_mip2_0), (vec2<u32>(iPxPos_5)), vec4<f32>((outValue_0), 0, 1));
    }
    return;
}

fn SpdStore_0( pix_0 : vec2<i32>,  outValue_1 : vec4<f32>,  index_1 : u32,  slice_3 : u32)
{
    if((index_1 >= u32(0)))
    {
        StorePyramid_0(pix_0, outValue_1.xy, index_1);
    }
    return;
}

var<workgroup> spdIntermediateR_0 : array<array<f32, i32(16)>, i32(16)>;

var<workgroup> spdIntermediateG_0 : array<array<f32, i32(16)>, i32(16)>;

var<workgroup> spdIntermediateB_0 : array<array<f32, i32(16)>, i32(16)>;

var<workgroup> spdIntermediateA_0 : array<array<f32, i32(16)>, i32(16)>;

fn SpdStoreIntermediate_0( x_5 : u32,  y_5 : u32,  value_0 : vec4<f32>)
{
    spdIntermediateR_0[x_5][y_5] = value_0.x;
    spdIntermediateG_0[x_5][y_5] = value_0.y;
    spdIntermediateB_0[x_5][y_5] = value_0.z;
    spdIntermediateA_0[x_5][y_5] = value_0.w;
    return;
}

fn ffxSpdWorkgroupShuffleBarrier_0()
{
    workgroupBarrier();
    return;
}

fn SpdLoadIntermediate_0( x_6 : u32,  y_6 : u32) -> vec4<f32>
{
    return vec4<f32>(spdIntermediateR_0[x_6][y_6], spdIntermediateG_0[x_6][y_6], spdIntermediateB_0[x_6][y_6], spdIntermediateA_0[x_6][y_6]);
}

fn SpdReduceIntermediate_0( i0_1 : vec2<u32>,  i1_1 : vec2<u32>,  i2_1 : vec2<u32>,  i3_1 : vec2<u32>) -> vec4<f32>
{
    return SpdReduce4_0(SpdLoadIntermediate_0(i0_1.x, i0_1.y), SpdLoadIntermediate_0(i1_1.x, i1_1.y), SpdLoadIntermediate_0(i2_1.x, i2_1.y), SpdLoadIntermediate_0(i3_1.x, i3_1.y));
}

fn SpdDownsampleMips_0_1_LDS_0( x_7 : u32,  y_7 : u32,  workGroupID_0 : vec2<u32>,  localInvocationIndex_0 : u32,  mip_0 : u32,  slice_4 : u32)
{
    var _S32 : vec2<u32> = workGroupID_0.xy;
    var _S33 : vec2<i32> = vec2<i32>(_S32 * vec2<u32>(u32(64)));
    var _S34 : u32 = x_7 * u32(2);
    var _S35 : i32 = i32(_S34);
    var _S36 : u32 = y_7 * u32(2);
    var _S37 : i32 = i32(_S36);
    var _S38 : vec2<i32> = vec2<i32>(_S32 * vec2<u32>(u32(32)));
    var _S39 : i32 = i32(x_7);
    var _S40 : i32 = i32(y_7);
    var pix_1 : vec2<i32> = _S38 + vec2<i32>(_S39, _S40);
    var v_0 : array<vec4<f32>, i32(4)>;
    var _S41 : vec4<f32> = SpdReduceLoadSourceImage_0(vec2<u32>(_S33 + vec2<i32>(_S35, _S37)), slice_4);
    v_0[i32(0)] = _S41;
    SpdStore_0(pix_1, _S41, u32(0), slice_4);
    var _S42 : i32 = i32(_S34 + u32(32));
    var _S43 : i32 = i32(x_7 + u32(16));
    var pix_2 : vec2<i32> = _S38 + vec2<i32>(_S43, _S40);
    var _S44 : vec4<f32> = SpdReduceLoadSourceImage_0(vec2<u32>(_S33 + vec2<i32>(_S42, _S37)), slice_4);
    v_0[i32(1)] = _S44;
    SpdStore_0(pix_2, _S44, u32(0), slice_4);
    var _S45 : i32 = i32(_S36 + u32(32));
    var _S46 : i32 = i32(y_7 + u32(16));
    var pix_3 : vec2<i32> = _S38 + vec2<i32>(_S39, _S46);
    var _S47 : vec4<f32> = SpdReduceLoadSourceImage_0(vec2<u32>(_S33 + vec2<i32>(_S35, _S45)), slice_4);
    v_0[i32(2)] = _S47;
    SpdStore_0(pix_3, _S47, u32(0), slice_4);
    var pix_4 : vec2<i32> = _S38 + vec2<i32>(_S43, _S46);
    var _S48 : vec4<f32> = SpdReduceLoadSourceImage_0(vec2<u32>(_S33 + vec2<i32>(_S42, _S45)), slice_4);
    v_0[i32(3)] = _S48;
    SpdStore_0(pix_4, _S48, u32(0), slice_4);
    if((mip_0 <= u32(1)))
    {
        return;
    }
    var i_1 : u32 = u32(0);
    loop
    {
        if((i_1 < u32(4)))
        {
        }
        else
        {
            break;
        }
        var _S49 : u32 = i_1;
        SpdStoreIntermediate_0(x_7, y_7, v_0[_S49]);
        ffxSpdWorkgroupShuffleBarrier_0();
        if((localInvocationIndex_0 < u32(64)))
        {
            var _S50 : u32 = _S34 + u32(1);
            var _S51 : u32 = _S36 + u32(1);
            var _S52 : vec4<f32> = SpdReduceIntermediate_0(vec2<u32>(_S34, _S36), vec2<u32>(_S50, _S36), vec2<u32>(_S34, _S51), vec2<u32>(_S50, _S51));
            v_0[_S49] = _S52;
            SpdStore_0(vec2<i32>(_S32 * vec2<u32>(u32(16))) + vec2<i32>(i32(x_7 + i_1 % u32(2) * u32(8)), i32(y_7 + i_1 / u32(2) * u32(8))), _S52, u32(1), slice_4);
        }
        ffxSpdWorkgroupShuffleBarrier_0();
        i_1 = i_1 + u32(1);
    }
    if((localInvocationIndex_0 < u32(64)))
    {
        SpdStoreIntermediate_0(x_7, y_7, v_0[i32(0)]);
        var _S53 : u32 = x_7 + u32(8);
        SpdStoreIntermediate_0(_S53, y_7, v_0[i32(1)]);
        var _S54 : u32 = y_7 + u32(8);
        SpdStoreIntermediate_0(x_7, _S54, v_0[i32(2)]);
        SpdStoreIntermediate_0(_S53, _S54, v_0[i32(3)]);
    }
    return;
}

fn SpdDownsampleMips_0_1_0( x_8 : u32,  y_8 : u32,  workGroupID_1 : vec2<u32>,  localInvocationIndex_1 : u32,  mip_1 : u32,  slice_5 : u32)
{
    SpdDownsampleMips_0_1_LDS_0(x_8, y_8, workGroupID_1, localInvocationIndex_1, mip_1, slice_5);
    return;
}

fn SpdDownsampleMip_2_0( x_9 : u32,  y_9 : u32,  workGroupID_2 : vec2<u32>,  localInvocationIndex_2 : u32,  mip_2 : u32,  slice_6 : u32)
{
    if((localInvocationIndex_2 < u32(64)))
    {
        var _S55 : u32 = x_9 * u32(2);
        var _S56 : u32 = y_9 * u32(2);
        var _S57 : u32 = _S55 + u32(1);
        var _S58 : u32 = _S56 + u32(1);
        var v_1 : vec4<f32> = SpdReduceIntermediate_0(vec2<u32>(_S55, _S56), vec2<u32>(_S57, _S56), vec2<u32>(_S55, _S58), vec2<u32>(_S57, _S58));
        SpdStore_0(vec2<i32>(workGroupID_2.xy * vec2<u32>(u32(8))) + vec2<i32>(i32(x_9), i32(y_9)), v_1, mip_2, slice_6);
        SpdStoreIntermediate_0(_S55 + y_9 % u32(2), _S56, v_1);
    }
    return;
}

fn SpdDownsampleMip_3_0( x_10 : u32,  y_10 : u32,  workGroupID_3 : vec2<u32>,  localInvocationIndex_3 : u32,  mip_3 : u32,  slice_7 : u32)
{
    if((localInvocationIndex_3 < u32(16)))
    {
        var _S59 : u32 = x_10 * u32(4);
        var _S60 : u32 = y_10 * u32(4);
        var _S61 : u32 = _S59 + u32(2);
        var _S62 : u32 = _S60 + u32(2);
        var v_2 : vec4<f32> = SpdReduceIntermediate_0(vec2<u32>(_S59, _S60), vec2<u32>(_S61, _S60), vec2<u32>(_S59 + u32(1), _S62), vec2<u32>(_S61 + u32(1), _S62));
        SpdStore_0(vec2<i32>(workGroupID_3.xy * vec2<u32>(u32(4))) + vec2<i32>(i32(x_10), i32(y_10)), v_2, mip_3, slice_7);
        SpdStoreIntermediate_0(_S59 + y_10, _S60, v_2);
    }
    return;
}

fn SpdDownsampleMip_4_0( x_11 : u32,  y_11 : u32,  workGroupID_4 : vec2<u32>,  localInvocationIndex_4 : u32,  mip_4 : u32,  slice_8 : u32)
{
    if((localInvocationIndex_4 < u32(4)))
    {
        var _S63 : u32 = x_11 * u32(8);
        var _S64 : u32 = y_11 * u32(2);
        var _S65 : u32 = y_11 * u32(8);
        var _S66 : u32 = _S63 + u32(4);
        var _S67 : u32 = _S65 + u32(4);
        var v_3 : vec4<f32> = SpdReduceIntermediate_0(vec2<u32>(_S63 + _S64, _S65), vec2<u32>(_S66 + _S64, _S65), vec2<u32>(_S63 + u32(1) + _S64, _S67), vec2<u32>(_S66 + u32(1) + _S64, _S67));
        SpdStore_0(vec2<i32>(workGroupID_4.xy * vec2<u32>(u32(2))) + vec2<i32>(i32(x_11), i32(y_11)), v_3, mip_4, slice_8);
        SpdStoreIntermediate_0(x_11 + _S64, u32(0), v_3);
    }
    return;
}

fn SpdDownsampleMip_5_0( workGroupID_5 : vec2<u32>,  localInvocationIndex_5 : u32,  mip_5 : u32,  slice_9 : u32)
{
    if((localInvocationIndex_5 < u32(1)))
    {
        SpdStore_0(vec2<i32>(workGroupID_5.xy), SpdReduceIntermediate_0(vec2<u32>(u32(0), u32(0)), vec2<u32>(u32(1), u32(0)), vec2<u32>(u32(2), u32(0)), vec2<u32>(u32(3), u32(0))), mip_5, slice_9);
    }
    return;
}

fn SpdDownsampleNextFour_0( x_12 : u32,  y_12 : u32,  workGroupID_6 : vec2<u32>,  localInvocationIndex_6 : u32,  baseMip_0 : u32,  mips_1 : u32,  slice_10 : u32)
{
    if((mips_1 <= baseMip_0))
    {
        return;
    }
    ffxSpdWorkgroupShuffleBarrier_0();
    SpdDownsampleMip_2_0(x_12, y_12, workGroupID_6, localInvocationIndex_6, baseMip_0, slice_10);
    var _S68 : u32 = baseMip_0 + u32(1);
    if((mips_1 <= _S68))
    {
        return;
    }
    ffxSpdWorkgroupShuffleBarrier_0();
    SpdDownsampleMip_3_0(x_12, y_12, workGroupID_6, localInvocationIndex_6, _S68, slice_10);
    var _S69 : u32 = baseMip_0 + u32(2);
    if((mips_1 <= _S69))
    {
        return;
    }
    ffxSpdWorkgroupShuffleBarrier_0();
    SpdDownsampleMip_4_0(x_12, y_12, workGroupID_6, localInvocationIndex_6, _S69, slice_10);
    var _S70 : u32 = baseMip_0 + u32(3);
    if((mips_1 <= _S70))
    {
        return;
    }
    ffxSpdWorkgroupShuffleBarrier_0();
    SpdDownsampleMip_5_0(workGroupID_6, localInvocationIndex_6, _S70, slice_10);
    return;
}

fn SpdDownsample_0( workGroupID_7 : vec2<u32>,  localInvocationIndex_7 : u32,  mips_2 : u32,  numWorkGroups_1 : u32,  slice_11 : u32)
{
    var sub_xy_0 : vec2<u32> = ffxRemapForWaveReduction_0(localInvocationIndex_7 % u32(64));
    var x_13 : u32 = sub_xy_0.x + u32(8) * (((localInvocationIndex_7 >> (u32(6)))) % u32(2));
    var y_13 : u32 = sub_xy_0.y + u32(8) * ((localInvocationIndex_7 >> (u32(7))));
    SpdDownsampleMips_0_1_0(x_13, y_13, workGroupID_7, localInvocationIndex_7, mips_2, slice_11);
    SpdDownsampleNextFour_0(x_13, y_13, workGroupID_7, localInvocationIndex_7, u32(2), mips_2, slice_11);
    return;
}

fn SpdDownsample_1( workGroupID_8 : vec2<u32>,  localInvocationIndex_8 : u32,  mips_3 : u32,  numWorkGroups_2 : u32,  slice_12 : u32,  workGroupOffset_1 : vec2<u32>)
{
    SpdDownsample_0(workGroupID_8 + workGroupOffset_1, localInvocationIndex_8, mips_3, numWorkGroups_2, slice_12);
    return;
}

fn ComputeShadingChangePyramid_0( WorkGroupId_0 : vec3<u32>,  LocalThreadIndex_0 : u32)
{
    SpdDownsample_1(WorkGroupId_0.xy, LocalThreadIndex_0, MipCount_0(), NumWorkGroups_0(), WorkGroupId_0.z, WorkGroupOffset_0());
    return;
}

@compute
@workgroup_size(256, 1, 1)
fn CS(@builtin(workgroup_id) WorkGroupId_1 : vec3<u32>, @builtin(local_invocation_index) LocalThreadIndex_1 : u32)
{
    ComputeShadingChangePyramid_0(WorkGroupId_1, LocalThreadIndex_1);
    return;
}

