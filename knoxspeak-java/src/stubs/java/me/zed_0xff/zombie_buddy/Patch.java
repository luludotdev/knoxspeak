// automatically generated from projectzomboid.jar (sha256 3c4a7c5f149d), ZombieBuddy.jar (sha256 eb79b9876332).
// do not edit
package me.zed_0xff.zombie_buddy;

@java.lang.annotation.Retention(java.lang.annotation.RetentionPolicy.RUNTIME)
@java.lang.annotation.Target({java.lang.annotation.ElementType.TYPE})
public @interface Patch {
    boolean IKnowWhatIAmDoing() default false;
    java.lang.String className();
    boolean isAdvice() default true;
    java.lang.String methodName();
    boolean strictMatch() default false;
    boolean warmUp() default false;
    @java.lang.annotation.Retention(java.lang.annotation.RetentionPolicy.RUNTIME)
    @java.lang.annotation.Target({java.lang.annotation.ElementType.METHOD})
    public @interface OnEnter {
        boolean skipOn() default false;
    }
    @java.lang.annotation.Retention(java.lang.annotation.RetentionPolicy.RUNTIME)
    @java.lang.annotation.Target({java.lang.annotation.ElementType.PARAMETER})
    public @interface This {
        boolean readOnly() default true;
    }
}
